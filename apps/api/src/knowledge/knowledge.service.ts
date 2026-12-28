import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { KnowledgeBase, KnowledgeDocument, ModelProvider } from '../prisma/client';
import { createHash } from 'node:crypto';
import type { ReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type {
  KnowledgeBaseSummary,
  KnowledgeCitation,
  KnowledgeDocumentSummary,
  KnowledgeSearchResult,
} from '@oteam/shared';
import {
  KNOWLEDGE_DOCUMENT_EXTENSIONS,
  KNOWLEDGE_SOURCE_FILENAMES,
} from '@oteam/shared';
import { getOteamHome } from '../config/paths';
import { openExistingFile } from '../common/safe-path';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateKnowledgeBaseDto,
  SetKnowledgeAgentsDto,
  SetKnowledgeSharesDto,
  UpdateKnowledgeBaseDto,
} from './dto';
import {
  PageIndexRuntimeError,
  PageIndexRuntimeService,
  type PageIndexBackend,
} from './pageindex-runtime.service';

export const KNOWLEDGE_PDF_MAX_BYTES = 50 * 1024 * 1024;
const MAX_EVIDENCE_CHARS = 24_000;

export function decodeMultipartFilename(raw: string): string {
  if (raw === '' || /[^\u0000-\u00ff]/.test(raw)) return raw;
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(raw, 'latin1'));
  } catch {
    return raw;
  }
  return decoded !== raw && /[^\u0000-\u024f]/.test(decoded) ? decoded : raw;
}

const DOCUMENT_EXTENSIONS = new Set<string>(KNOWLEDGE_DOCUMENT_EXTENSIONS);
const SOURCE_FILENAMES = new Set<string>(KNOWLEDGE_SOURCE_FILENAMES);
const OLE_HEADER = Buffer.from('d0cf11e0a1b11ae1', 'hex');

export interface KnowledgeDocumentFormat {
  extension: string;
  mimeType: string;
  sourceName: string;
}

export function resolveKnowledgeDocumentFormat(rawName: string): KnowledgeDocumentFormat | null {
  const name = decodeMultipartFilename(rawName);
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  if (!DOCUMENT_EXTENSIONS.has(extension) && !SOURCE_FILENAMES.has(name)) return null;
  const mimeType = extension === 'pdf'
    ? 'application/pdf'
    : extension === 'doc'
      ? 'application/msword'
      : extension === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : extension === 'md' || extension === 'markdown'
          ? 'text/markdown'
          : extension === 'html' || extension === 'htm'
            ? 'text/html'
            : extension === 'json' || extension === 'jsonl'
              ? 'application/json'
              : 'text/plain';
  return {
    extension: SOURCE_FILENAMES.has(name) ? '' : extension,
    mimeType,
    sourceName: SOURCE_FILENAMES.has(name) ? 'source' : `source.${extension}`,
  };
}

function assertKnowledgeDocumentHeader(format: KnowledgeDocumentFormat, buffer: Buffer): void {
  if (format.extension === 'pdf' && !buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    throw new BadRequestException('Invalid PDF file');
  }
  if (format.extension === 'doc' && !buffer.subarray(0, 8).equals(OLE_HEADER)) {
    throw new BadRequestException('Invalid DOC file');
  }
  if (format.extension === 'docx' && !buffer.subarray(0, 4).equals(Buffer.from('PK\x03\x04', 'binary'))) {
    throw new BadRequestException('Invalid DOCX file');
  }
}

function pdfDisplayName(name: string): string {
  const safe = name.replace(/[\\/\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+/, '').trim().slice(0, 180);
  return /\.pdf$/i.test(safe) ? safe : `${safe.replace(/\.[^.]+$/, '') || 'document'}.pdf`;
}

export interface UploadedKnowledgeFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

interface ResolvedKnowledgeModel {
  provider: ModelProvider;
  model: string;
}

@Injectable()
export class KnowledgeService {
  private readonly indexControllers = new Map<string, AbortController>();
  private readonly scheduledIndexVersions = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: PageIndexRuntimeService,
  ) {}

  async onModuleInit(): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.knowledgeIndexJob.updateMany({
        where: { status: 'processing' },
        data: { status: 'interrupted', error: 'API restarted during indexing', finishedAt: now },
      }),
      this.prisma.knowledgeDocumentVersion.updateMany({
        where: { status: 'processing' },
        data: { status: 'queued', error: 'API restarted during indexing' },
      }),
    ]);
    const jobs = await this.prisma.knowledgeIndexJob.findMany({
      where: { status: { in: ['queued', 'interrupted'] } },
      select: { id: true, documentVersionId: true, status: true },
      orderBy: { createdAt: 'asc' },
    });
    for (const job of jobs) {
      if (job.status === 'interrupted') {
        await this.prisma.knowledgeIndexJob.update({
          where: { id: job.id },
          data: { status: 'queued', attempt: { increment: 1 }, error: null, finishedAt: null },
        });
      }
      this.scheduleIndex(job.documentVersionId);
    }
    const deleting = await this.prisma.knowledgeDocument.findMany({
      where: { status: { in: ['deleting', 'delete_failed'] } },
      select: { id: true },
    });
    for (const document of deleting) {
      await this.cleanupDocument(document.id).catch((error) => {
        console.warn('[knowledge] failed to resume document deletion:', error);
      });
    }
    const deletingBases = await this.prisma.knowledgeBase.findMany({
      where: { status: { in: ['deleting', 'delete_failed'] } },
      select: { id: true },
    });
    for (const base of deletingBases) {
      await this.cleanupKnowledgeBase(base.id).catch((error) => {
        console.warn('[knowledge] failed to resume knowledge base deletion:', error);
      });
    }
  }

  private root(): string {
    return join(getOteamHome(), 'knowledge');
  }

  private storagePath(knowledgeBaseId: string): string {
    return join(this.root(), 'pageindex', knowledgeBaseId);
  }

  private accessWhere(userId: string) {
    return {
      status: 'active',
      OR: [
        { ownerId: userId },
        { visibility: 'team' },
        { shares: { some: { userId } } },
      ],
    };
  }

  private async assertAccess(userId: string, id: string): Promise<KnowledgeBase> {
    const row = await this.prisma.knowledgeBase.findFirst({
      where: { id, ...this.accessWhere(userId) },
    });
    if (!row) throw new NotFoundException('Knowledge base not found');
    return row;
  }

  private async assertOwner(userId: string, id: string): Promise<KnowledgeBase> {
    const row = await this.prisma.knowledgeBase.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Knowledge base not found');
    if (row.ownerId !== userId) throw new ForbiddenException('Only the owner can manage this knowledge base');
    return row;
  }

  private async audit(
    actorId: string,
    knowledgeBaseId: string | null,
    action: string,
    detail: Record<string, unknown> = {},
  ): Promise<void> {
    await this.prisma.knowledgeAuditEvent.create({
      data: { actorId, knowledgeBaseId, action, detail: JSON.stringify(detail).slice(0, 4000) },
    });
  }

  private toSummary(
    row: KnowledgeBase & {
      documents: { status: string }[];
      shares?: { user: { id: string; name: string; email: string } }[];
      owner?: { name: string };
    },
  ): KnowledgeBaseSummary {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      visibility: row.visibility === 'team' ? 'team' : 'private',
      ownerId: row.ownerId,
      ownerName: row.owner?.name,
      enabled: row.enabled,
      documentCount: row.documents.length,
      readyDocumentCount: row.documents.filter((doc) => doc.status === 'ready').length,
      indexProviderKey: row.indexProviderKey,
      indexModel: row.indexModel,
      retrievalProviderKey: row.retrievalProviderKey,
      retrievalModel: row.retrievalModel,
      sharedWith: row.shares?.map((share) => share.user),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async list(userId: string): Promise<KnowledgeBaseSummary[]> {
    const rows = await this.prisma.knowledgeBase.findMany({
      where: this.accessWhere(userId),
      include: {
        documents: { select: { status: true } },
        shares: { include: { user: { select: { id: true, name: true, email: true } } } },
        owner: { select: { name: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((row) => this.toSummary(row));
  }

  async get(userId: string, id: string): Promise<KnowledgeBaseSummary> {
    const row = await this.prisma.knowledgeBase.findFirst({
      where: { id, ...this.accessWhere(userId) },
      include: {
        documents: { select: { status: true } },
        shares: { include: { user: { select: { id: true, name: true, email: true } } } },
        owner: { select: { name: true } },
      },
    });
    if (!row) throw new NotFoundException('Knowledge base not found');
    return this.toSummary(row);
  }

  async create(userId: string, dto: CreateKnowledgeBaseDto): Promise<KnowledgeBaseSummary> {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Knowledge base name is required');
    const row = await this.prisma.knowledgeBase.create({
      data: {
        ownerId: userId,
        name,
        description: dto.description?.trim() ?? '',
        visibility: dto.visibility ?? 'private',
        indexProviderKey: dto.indexProviderKey || null,
        indexModel: dto.indexModel || null,
        retrievalProviderKey: dto.retrievalProviderKey || null,
        retrievalModel: dto.retrievalModel || null,
      },
      include: {
        documents: true,
        shares: { include: { user: { select: { id: true, name: true, email: true } } } },
        owner: { select: { name: true } },
      },
    });
    await this.audit(userId, row.id, 'knowledge_base.created', { name: row.name });
    return this.toSummary(row);
  }

  async update(userId: string, id: string, dto: UpdateKnowledgeBaseDto): Promise<KnowledgeBaseSummary> {
    const current = await this.assertOwner(userId, id);
    if (current.visibility === 'team' && dto.visibility === 'private') {
      throw new BadRequestException('A team knowledge base cannot be changed to private');
    }
    const row = await this.prisma.knowledgeBase.update({
      where: { id },
      data: {
        name: dto.name?.trim() || undefined,
        description: dto.description?.trim(),
        visibility: dto.visibility,
        enabled: dto.enabled,
        indexProviderKey: dto.indexProviderKey,
        indexModel: dto.indexModel,
        retrievalProviderKey: dto.retrievalProviderKey,
        retrievalModel: dto.retrievalModel,
      },
      include: { documents: true, shares: { include: { user: true } }, owner: true },
    });
    await this.audit(userId, id, 'knowledge_base.updated');
    return this.toSummary(row);
  }

  async setShares(userId: string, id: string, dto: SetKnowledgeSharesDto): Promise<KnowledgeBaseSummary> {
    await this.assertOwner(userId, id);
    const userIds = [...new Set(dto.userIds)];
    if (userIds.length > 0) {
      const count = await this.prisma.user.count({ where: { id: { in: userIds } } });
      if (count !== userIds.length) throw new BadRequestException('Unknown user in share list');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.knowledgeShare.deleteMany({ where: { knowledgeBaseId: id } });
      if (userIds.length > 0) {
        await tx.knowledgeShare.createMany({
          data: userIds.map((shareUserId) => ({ knowledgeBaseId: id, userId: shareUserId })),
        });
      }
    });
    await this.audit(userId, id, 'knowledge_base.shared', { userIds });
    return this.get(userId, id);
  }

  async getAgents(userId: string, id: string): Promise<string[]> {
    await this.assertAccess(userId, id);
    const bindings = await this.prisma.agentKnowledgeBinding.findMany({
      where: { userId, knowledgeBaseId: id },
      select: { agentId: true },
    });
    return bindings.map((binding) => binding.agentId);
  }

  async setAgents(userId: string, id: string, dto: SetKnowledgeAgentsDto): Promise<void> {
    await this.assertAccess(userId, id);
    const agentIds = [...new Set(dto.agentIds)];
    if (agentIds.length > 0) {
      const count = await this.prisma.agent.count({ where: { id: { in: agentIds }, enabled: true } });
      if (count !== agentIds.length) throw new BadRequestException('Unknown or disabled agent');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.agentKnowledgeBinding.deleteMany({
        where: { userId, knowledgeBaseId: id },
      });
      if (agentIds.length > 0) {
        await tx.agentKnowledgeBinding.createMany({
          data: agentIds.map((agentId) => ({ userId, agentId, knowledgeBaseId: id })),
        });
      }
    });
    await this.audit(userId, id, 'knowledge_base.agents', { agentIds });
  }

  async resolveForTurn(
    userId: string,
    agentId: string,
    selectedIds: string[],
    excludedIds: string[],
  ): Promise<KnowledgeBase[]> {
    const accessible = await this.prisma.knowledgeBase.findMany({
      where: { enabled: true, ...this.accessWhere(userId) },
    });
    const accessibleIds = new Set(accessible.map((row) => row.id));
    const defaults = await this.prisma.agentKnowledgeBinding.findMany({
      where: { userId, agentId },
      select: { knowledgeBaseId: true },
    });
    const excluded = new Set(excludedIds);
    return accessible.filter(
      (row) =>
        !excluded.has(row.id) &&
        (selectedIds.includes(row.id) || defaults.some((item) => item.knowledgeBaseId === row.id)),
    ).filter((row) => accessibleIds.has(row.id));
  }

  private safeName(raw: string): string {
    const base = decodeMultipartFilename(raw)
      .replace(/[\\/\u0000-\u001f<>:"|?*]/g, '_')
      .replace(/^\.+/, '')
      .trim()
      .slice(0, 180);
    return base || 'document.pdf';
  }

  async upload(
    userId: string,
    knowledgeBaseId: string,
    file: UploadedKnowledgeFile | undefined,
  ): Promise<KnowledgeDocumentSummary> {
    const kb = await this.assertOwner(userId, knowledgeBaseId);
    if (!file || file.buffer.length === 0) throw new BadRequestException('Document file is required');
    if (file.size > KNOWLEDGE_PDF_MAX_BYTES || file.buffer.length > KNOWLEDGE_PDF_MAX_BYTES) {
      throw new BadRequestException('Document exceeds the 50MB limit');
    }
    const format = resolveKnowledgeDocumentFormat(file.originalname);
    if (!format) {
      throw new BadRequestException('Unsupported document format. Upload PDF, Word, text, Markdown, or source-code files');
    }
    assertKnowledgeDocumentHeader(format, file.buffer);
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const duplicate = await this.prisma.knowledgeDocument.findFirst({
      where: { knowledgeBaseId, sha256 },
    });
    if (duplicate) return this.documentSummary(duplicate);

    const originalName = this.safeName(file.originalname);
    const document = await this.prisma.knowledgeDocument.create({
      data: {
        knowledgeBaseId,
        ownerId: userId,
        originalName,
        mimeType: format.mimeType,
        size: file.buffer.length,
        sha256,
        status: 'queued',
      },
    });
    let directory: string | undefined;
    try {
      const version = await this.prisma.knowledgeDocumentVersion.create({
        data: {
          documentId: document.id,
          version: 1,
          sourcePath: '',
          status: 'queued',
          indexMode: format.extension === 'pdf' ? 'flash' : 'standard',
        },
      });
      directory = join(this.root(), 'documents', document.id, 'v1');
      const originalPath = join(directory, format.sourceName);
      const sourcePath = format.extension === 'pdf' ? originalPath : join(directory, 'source.pdf');
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(originalPath, file.buffer, { flag: 'wx', mode: 0o600 });
      let converted: { pageCount: number } | undefined;
      if (format.extension !== 'pdf') {
        try {
          converted = await this.runtime.convert({
            sourcePath: originalPath,
            outputPath: sourcePath,
            originalName,
          });
        } catch (error) {
          if (error instanceof PageIndexRuntimeError && error.code.startsWith('CONVERSION_')) {
            throw new BadRequestException(error.message);
          }
          throw error;
        }
      }
      await this.prisma.knowledgeDocumentVersion.update({
        where: { id: version.id },
        data: { sourcePath, pageCount: converted?.pageCount ?? 0 },
      });
      await this.prisma.knowledgeIndexJob.create({
        data: { documentVersionId: version.id, status: 'queued', attempt: 1 },
      });
      await this.audit(userId, knowledgeBaseId, 'document.uploaded', {
        documentId: document.id,
        name: document.originalName,
        size: document.size,
        format: format.extension || 'text',
      });
      this.scheduleIndex(version.id);
      return this.documentSummary({ ...document, status: 'queued' });
    } catch (error) {
      await this.prisma.knowledgeDocument.delete({ where: { id: document.id } }).catch(() => undefined);
      if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  private scheduleIndex(documentVersionId: string): void {
    if (this.scheduledIndexVersions.has(documentVersionId)) return;
    this.scheduledIndexVersions.add(documentVersionId);
    setImmediate(() => {
      void this.runIndex(documentVersionId)
        .catch((error) => {
          console.error('[knowledge] index job crashed', error);
        })
        .finally(() => {
          this.scheduledIndexVersions.delete(documentVersionId);
        });
    });
  }

  private async resolveModel(kb: KnowledgeBase, role: 'index' | 'retrieval'): Promise<ResolvedKnowledgeModel> {
    const configuredKey = role === 'index' ? kb.indexProviderKey : kb.retrievalProviderKey;
    const configuredModel = role === 'index' ? kb.indexModel : kb.retrievalModel;
    const envKey = role === 'index'
      ? process.env.OTEAM_KNOWLEDGE_INDEX_PROVIDER
      : process.env.OTEAM_KNOWLEDGE_RETRIEVAL_PROVIDER;
    const envModel = role === 'index'
      ? process.env.OTEAM_KNOWLEDGE_INDEX_MODEL
      : process.env.OTEAM_KNOWLEDGE_RETRIEVAL_MODEL;
    let provider: ModelProvider | null = null;
    if (configuredKey || envKey) {
      provider = await this.prisma.modelProvider.findUnique({
        where: { key: configuredKey || envKey },
      });
    } else {
      provider = await this.prisma.modelProvider.findFirst({
        where: { enabled: true, protocol: 'openai-chat' },
        orderBy: { key: 'asc' },
      });
    }
    if (!provider || !provider.enabled) {
      throw new ServiceUnavailableException('Knowledge model provider is not configured or disabled');
    }
    if (provider.protocol !== 'openai-chat') {
      throw new BadRequestException('PageIndex requires an OpenAI Chat Completions compatible provider');
    }
    const model = configuredModel || envModel || provider.model;
    if (!model) throw new BadRequestException('Knowledge model is not configured');
    return { provider, model };
  }

  private backend(provider: ModelProvider): PageIndexBackend {
    return {
      apiKey: provider.apiKey || undefined,
      apiBase: provider.baseUrl || undefined,
      timeout: 90,
      maxRetries: 1,
    };
  }

  private async runIndex(documentVersionId: string): Promise<void> {
    const version = await this.prisma.knowledgeDocumentVersion.findUnique({
      where: { id: documentVersionId },
      include: { document: { include: { knowledgeBase: true } } },
    });
    if (!version || version.status !== 'queued') return;
    const job = await this.prisma.knowledgeIndexJob.findFirst({
      where: { documentVersionId, status: 'queued' },
      orderBy: { attempt: 'desc' },
    });
    if (!job) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.knowledgeIndexJob.update({
        where: { id: job.id },
        data: { status: 'processing', startedAt: new Date(), progress: 10 },
      });
      await tx.knowledgeDocumentVersion.update({
        where: { id: version.id },
        data: { status: 'processing' },
      });
      await tx.knowledgeDocument.update({
        where: { id: version.documentId },
        data: { status: 'indexing' },
      });
    });

    const controller = new AbortController();
    this.indexControllers.set(documentVersionId, controller);
    try {
      const kb = version.document.knowledgeBase;
      const resolved = await this.resolveModel(kb, 'index');
      await this.prisma.knowledgeDocumentVersion.update({
        where: { id: version.id },
        data: {
          indexProviderKey: resolved.provider.key,
          indexModel: resolved.model,
        },
      });
      let mode: 'flash' | 'standard' = version.indexMode === 'standard' ? 'standard' : 'flash';
      const input = {
        sourcePath: version.sourcePath,
        storagePath: this.storagePath(kb.id),
        documentId: version.documentId,
        version: version.version,
        displayName: this.safeName(version.document.originalName),
        indexModel: resolved.model,
        backend: this.backend(resolved.provider),
        mode,
      };
      let result;
      try {
        result = await this.runtime.index(input, controller.signal);
      } catch (error) {
        if (
          mode !== 'flash'
          || !(error instanceof PageIndexRuntimeError)
          || error.code !== 'FLASH_NO_STRUCTURE'
          || controller.signal.aborted
        ) {
          throw error;
        }
        mode = 'standard';
        input.mode = mode;
        await this.prisma.knowledgeDocumentVersion.update({
          where: { id: version.id },
          data: { indexMode: mode },
        });
        result = await this.runtime.index(input, controller.signal);
      }
      const current = await this.prisma.knowledgeDocument.findUnique({
        where: { id: version.documentId },
        select: { status: true },
      });
      if (!current || current.status === 'deleting' || current.status === 'delete_failed') {
        await this.runtime.deleteDocument({
          storagePath: this.storagePath(kb.id),
          pageIndexDocId: result.pageIndexDocId,
        }).catch(() => undefined);
        return;
      }
      await this.prisma.$transaction(async (tx) => {
        await tx.knowledgeDocumentVersion.update({
          where: { id: version.id },
          data: {
            pageIndexDocId: result.pageIndexDocId,
            status: 'ready',
            pageCount: result.pageCount ?? 0,
            indexedAt: new Date(),
            error: null,
          },
        });
        await tx.knowledgeDocument.update({
          where: { id: version.documentId },
          data: {
            currentVersionId: version.id,
            status: 'ready',
            pageCount: result.pageCount ?? 0,
          },
        });
        await tx.knowledgeIndexJob.update({
          where: { id: job.id },
          data: { status: 'completed', progress: 100, finishedAt: new Date(), error: null },
        });
      });
      await this.audit(kb.ownerId, kb.id, 'document.indexed', {
        documentId: version.documentId,
        versionId: version.id,
        pageIndexDocId: result.pageIndexDocId,
        indexMode: mode,
      });
    } catch (error) {
      const current = await this.prisma.knowledgeDocument.findUnique({
        where: { id: version.documentId },
        select: { status: true },
      }).catch(() => null);
      if (!current || current.status === 'deleting' || current.status === 'delete_failed') return;
      const message = error instanceof Error ? error.message.slice(0, 2000) : String(error);
      await this.prisma.$transaction(async (tx) => {
        await tx.knowledgeDocumentVersion.update({
          where: { id: version.id },
          data: { status: 'failed', error: message },
        });
        await tx.knowledgeDocument.update({
          where: { id: version.documentId },
          data: { status: version.document.currentVersionId ? 'ready' : 'failed' },
        });
        await tx.knowledgeIndexJob.update({
          where: { id: job.id },
          data: { status: 'failed', error: message, finishedAt: new Date() },
        });
      });
    } finally {
      this.indexControllers.delete(documentVersionId);
    }
  }

  async reindex(userId: string, documentId: string): Promise<KnowledgeDocumentSummary> {
    const document = await this.prisma.knowledgeDocument.findUnique({
      where: { id: documentId },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!document) throw new NotFoundException('Document not found');
    await this.assertOwner(userId, document.knowledgeBaseId);
    const active = await this.prisma.knowledgeIndexJob.findFirst({
      where: { documentVersion: { documentId }, status: { in: ['queued', 'processing'] } },
    });
    if (active) throw new BadRequestException('An index job is already running');
    const latest = document.versions[0];
    const sourcePath = latest?.sourcePath;
    if (!sourcePath) throw new BadRequestException('Source PDF is unavailable');
    const version = await this.prisma.knowledgeDocumentVersion.create({
      data: {
        documentId,
        version: (latest?.version ?? 0) + 1,
        sourcePath,
        status: 'queued',
        indexMode: latest?.indexMode === 'standard' ? 'standard' : 'flash',
      },
    });
    await this.prisma.knowledgeIndexJob.create({
      data: { documentVersionId: version.id, status: 'queued' },
    });
    await this.prisma.knowledgeDocument.update({
      where: { id: documentId },
      data: { status: 'indexing' },
    });
    this.scheduleIndex(version.id);
    return this.documentSummary({ ...document, status: 'indexing' });
  }

  private documentSummary(row: KnowledgeDocument): KnowledgeDocumentSummary {
    return {
      id: row.id,
      knowledgeBaseId: row.knowledgeBaseId,
      originalName: this.safeName(row.originalName),
      mimeType: row.mimeType,
      size: row.size,
      pageCount: row.pageCount,
      status: row.status as KnowledgeDocumentSummary['status'],
      currentVersionId: row.currentVersionId,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listDocuments(userId: string, knowledgeBaseId: string): Promise<KnowledgeDocumentSummary[]> {
    await this.assertAccess(userId, knowledgeBaseId);
    const rows = await this.prisma.knowledgeDocument.findMany({
      where: { knowledgeBaseId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => this.documentSummary(row));
  }

  async getDocument(userId: string, documentId: string): Promise<KnowledgeDocumentSummary> {
    const row = await this.prisma.knowledgeDocument.findUnique({ where: { id: documentId } });
    if (!row) throw new NotFoundException('Document not found');
    await this.assertAccess(userId, row.knowledgeBaseId);
    return this.documentSummary(row);
  }

  async documentContent(
    userId: string,
    documentId: string,
  ): Promise<{ stream: ReadStream; name: string; size: number }> {
    const row = await this.prisma.knowledgeDocument.findUnique({ where: { id: documentId } });
    if (!row) throw new NotFoundException('Document not found');
    await this.assertAccess(userId, row.knowledgeBaseId);
    const version = row.currentVersionId
      ? await this.prisma.knowledgeDocumentVersion.findUnique({ where: { id: row.currentVersionId } })
      : null;
    if (!version) throw new NotFoundException('Document version not found');
    const root = join(this.root(), 'documents');
    const opened = await openExistingFile(root, relative(root, version.sourcePath));
    return {
      stream: opened.handle.createReadStream({ autoClose: true }),
      name: pdfDisplayName(row.originalName),
      size: opened.size,
    };
  }

  async deleteDocument(userId: string, documentId: string): Promise<void> {
    const row = await this.prisma.knowledgeDocument.findUnique({
      where: { id: documentId },
    });
    if (!row) throw new NotFoundException('Document not found');
    await this.assertOwner(userId, row.knowledgeBaseId);
    await this.prisma.knowledgeDocument.update({
      where: { id: documentId },
      data: { status: 'deleting' },
    });
    await this.cleanupDocument(documentId);
    await this.audit(userId, row.knowledgeBaseId, 'document.deleted', { documentId });
  }

  private async cleanupDocument(documentId: string): Promise<void> {
    const row = await this.prisma.knowledgeDocument.findUnique({
      where: { id: documentId },
      include: { versions: true },
    });
    if (!row) return;
    for (const version of row.versions) {
      this.indexControllers.get(version.id)?.abort();
      await this.prisma.knowledgeIndexJob.updateMany({
        where: { documentVersionId: version.id, status: { in: ['queued', 'processing'] } },
        data: { status: 'cancelled', finishedAt: new Date(), error: 'Document deleted' },
      });
    }
    try {
      for (const version of row.versions) {
        if (version.pageIndexDocId) {
          await this.runtime.deleteDocument({
            storagePath: this.storagePath(row.knowledgeBaseId),
            pageIndexDocId: version.pageIndexDocId,
          });
        }
      }
      await rm(join(this.root(), 'documents', documentId), { recursive: true, force: true });
      await this.prisma.knowledgeDocument.delete({ where: { id: documentId } });
    } catch (error) {
      await this.prisma.knowledgeDocument.updateMany({
        where: { id: documentId },
        data: { status: 'delete_failed' },
      });
      throw error;
    }
  }

  async deleteKnowledgeBase(userId: string, id: string): Promise<void> {
    await this.assertOwner(userId, id);
    await this.prisma.knowledgeBase.update({
      where: { id },
      data: { status: 'deleting' },
    });
    await this.cleanupKnowledgeBase(id);
    await this.audit(userId, null, 'knowledge_base.deleted', { knowledgeBaseId: id });
  }

  private async cleanupKnowledgeBase(id: string): Promise<void> {
    const documents = await this.prisma.knowledgeDocument.findMany({
      where: { knowledgeBaseId: id },
      include: { versions: true },
    });
    for (const document of documents) {
      for (const version of document.versions) {
        this.indexControllers.get(version.id)?.abort();
      }
      await this.cleanupDocument(document.id);
    }
    try {
      await rm(join(this.root(), 'pageindex', id), { recursive: true, force: true });
      await this.prisma.knowledgeBase.delete({ where: { id } });
    } catch (error) {
      await this.prisma.knowledgeBase.updateMany({
        where: { id },
        data: { status: 'delete_failed' },
      });
      throw error;
    }
  }

  async search(
    userId: string,
    knowledgeBaseIds: string[],
    question: string,
    signal?: AbortSignal,
  ): Promise<KnowledgeSearchResult> {
    const started = Date.now();
    const ids = [...new Set(knowledgeBaseIds)];
    if (ids.length === 0) return { citations: [], durationMs: 0 };
    const bases = await this.prisma.knowledgeBase.findMany({
      where: { enabled: true, id: { in: ids }, ...this.accessWhere(userId) },
      include: {
        documents: {
          where: { status: 'ready', currentVersionId: { not: null } },
          include: { versions: true },
        },
      },
    });
    const citations: KnowledgeCitation[] = [];
    let model: string | undefined;
    let toolRounds = 0;
    let usage: KnowledgeSearchResult['usage'];
    for (const kb of bases) {
      const versions = kb.documents
        .map((doc) => doc.versions.find((version) => version.id === doc.currentVersionId))
        .filter((version): version is NonNullable<typeof version> => Boolean(version?.pageIndexDocId));
      if (versions.length === 0) continue;
      try {
        const resolved = await this.resolveModel(kb, 'retrieval');
        const result = await this.runtime.retrieve({
          storagePath: this.storagePath(kb.id),
          docIds: versions.map((version) => version.pageIndexDocId as string),
          question,
          retrievalModel: resolved.model,
          backend: this.backend(resolved.provider),
          maxTurns: 10,
          maxPages: 12,
        }, signal);
        model = result.model ?? model;
        toolRounds += result.toolRounds ?? 0;
        if (result.usage) {
          const number = (value: unknown): number =>
            typeof value === 'number' && Number.isFinite(value) ? value : 0;
          const inputTokens = number(result.usage.prompt_tokens ?? result.usage.inputTokens);
          const outputTokens = number(result.usage.completion_tokens ?? result.usage.outputTokens);
          const cacheReadTokens = number(
            result.usage.prompt_tokens_details && typeof result.usage.prompt_tokens_details === 'object'
              ? (result.usage.prompt_tokens_details as Record<string, unknown>).cached_tokens
              : result.usage.cacheReadTokens,
          );
          usage = {
            inputTokens,
            outputTokens,
            cacheReadTokens,
            totalTokens: number(result.usage.total_tokens) || inputTokens + outputTokens,
          };
        }
        for (const item of result.evidence) {
          const version = versions.find((entry) => entry.pageIndexDocId === item.pageIndexDocId);
          const document = kb.documents.find((entry) => entry.id === version?.documentId);
          if (!version || !document || !item.text.trim()) continue;
          citations.push({
            id: `${version.id}:${item.pageIndex}`,
            knowledgeBaseId: kb.id,
            knowledgeBaseName: kb.name,
            documentId: document.id,
            documentName: this.safeName(document.originalName),
            versionId: version.id,
            pageIndex: item.pageIndex,
            snippet: item.text.slice(0, 1800),
          });
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new ServiceUnavailableException(
          error instanceof Error ? error.message : 'Knowledge retrieval failed',
        );
      }
    }
    const currentlyAccessible = await this.prisma.knowledgeBase.findMany({
      where: { id: { in: ids }, enabled: true, ...this.accessWhere(userId) },
      select: { id: true },
    });
    const accessible = new Set(currentlyAccessible.map((kb) => kb.id));
    const filtered = citations.filter((citation) => accessible.has(citation.knowledgeBaseId));
    let remaining = MAX_EVIDENCE_CHARS;
    const bounded = filtered.filter((citation) => {
      if (remaining <= 0) return false;
      if (citation.snippet.length > remaining) citation.snippet = citation.snippet.slice(0, remaining);
      remaining -= citation.snippet.length;
      return true;
    });
    return { citations: bounded.slice(0, 12), durationMs: Date.now() - started, model, toolRounds, usage };
  }

  async citationContent(
    userId: string,
    documentId: string,
    citationId: string,
  ): Promise<KnowledgeCitation> {
    const match = /^([^:]+):(\d+)$/.exec(citationId);
    if (!match) throw new BadRequestException('Invalid citation id');
    const version = await this.prisma.knowledgeDocumentVersion.findFirst({
      where: { id: match[1], documentId },
      include: { document: { include: { knowledgeBase: true } } },
    });
    if (!version?.pageIndexDocId) throw new NotFoundException('Citation not found');
    await this.assertAccess(userId, version.document.knowledgeBaseId);
    const page = Number(match[2]);
    if (page < 1 || page > version.pageCount) throw new NotFoundException('Citation page not found');
    const result = await this.runtime.pageContent({
      storagePath: this.storagePath(version.document.knowledgeBaseId),
      pageIndexDocId: version.pageIndexDocId,
      pageIndex: page,
    });
    return {
      id: citationId,
      knowledgeBaseId: version.document.knowledgeBaseId,
      knowledgeBaseName: version.document.knowledgeBase.name,
      documentId,
      documentName: this.safeName(version.document.originalName),
      versionId: version.id,
      pageIndex: page,
      snippet: result.text.slice(0, 4000),
    };
  }

  async listColleagues(userId: string) {
    return this.prisma.user.findMany({
      where: { id: { not: userId } },
      select: { id: true, name: true, email: true, avatar: true },
      orderBy: { name: 'asc' },
    });
  }

  async runtimeHealth() {
    return this.runtime.health();
  }
}
