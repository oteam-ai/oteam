import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../prisma/client';
import type { Workspace as WorkspaceRow } from '../prisma/client';
import type { Workspace, WorkspaceDirEntry, WorkspaceDirListing, WorkspaceFile } from '@oteam/shared';
import { createWriteStream, type ReadStream } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { basename, extname, isAbsolute, join } from 'node:path';
import { getUserHome } from '../config/paths';
import {
  canonicalPathForHandle,
  lstatChild,
  openExistingDirectoryAt,
  openExistingFileAt,
  openUserHomeHandle,
  openWorkspaceRootHandle,
  readDirectoryHandle,
  verifyRootInside,
  writeFileExclusiveAt,
} from '../common/safe-path';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';

/** Maximum workspace directory name length, in characters. */
export const WORKSPACE_NAME_MAX_LENGTH = 64;

/** Maximum size of a composer attachment saved into a workspace. */
export const WORKSPACE_FILE_MAX_BYTES = 200 * 1024 * 1024;

/** Maximum entries returned by one directory listing. */
const DIR_LISTING_MAX_ENTRIES = 1000;

export interface UploadedWorkspaceFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

interface OpenedWorkspaceFile {
  handle: FileHandle;
  name: string;
  relativePath: string;
  mediaType: string;
  size: number;
}

/** Minimal extension → MIME map used when serving workspace files inline. */
const FILE_MIME_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  json: 'application/json; charset=utf-8',
  yaml: 'text/yaml; charset=utf-8',
  yml: 'text/yaml; charset=utf-8',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf',
  js: 'text/plain; charset=utf-8',
  jsx: 'text/plain; charset=utf-8',
  ts: 'text/plain; charset=utf-8',
  tsx: 'text/plain; charset=utf-8',
  css: 'text/plain; charset=utf-8',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  xml: 'text/plain; charset=utf-8',
  py: 'text/plain; charset=utf-8',
  go: 'text/plain; charset=utf-8',
  rs: 'text/plain; charset=utf-8',
  java: 'text/plain; charset=utf-8',
  c: 'text/plain; charset=utf-8',
  h: 'text/plain; charset=utf-8',
  cpp: 'text/plain; charset=utf-8',
  hpp: 'text/plain; charset=utf-8',
  sh: 'text/plain; charset=utf-8',
  toml: 'text/plain; charset=utf-8',
  sql: 'text/plain; charset=utf-8',
  log: 'text/plain; charset=utf-8',
};

/** Office formats LibreOffice can render to PDF for the preview panel. */
const OFFICE_EXTENSIONS = new Set([
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf',
]);

export function isOfficeFile(name: string): boolean {
  return OFFICE_EXTENSIONS.has(extname(name).slice(1).toLowerCase());
}

const execFileAsync = promisify(execFile);
const LIBREOFFICE_BIN = process.env.LIBREOFFICE_BIN ?? 'libreoffice';

export function fileMimeType(name: string): string {
  const extension = extname(name).slice(1).toLowerCase();
  return FILE_MIME_TYPES[extension] ?? 'application/octet-stream';
}

/**
 * Workspace CRUD. A workspace is a named directory under the user's home:
 * `$OTEAM_HOME/<userId>/<name>`. The row is the source of truth; the directory
 * is created eagerly so agents can immediately run with `cwd = path`.
 */
@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
  ) {}

  /** All workspaces of a user, oldest first, with non-archived conversation counts. */
  async list(userId: string): Promise<Workspace[]> {
    const workspaces = await this.prisma.workspace.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      include: {
        _count: { select: { conversations: { where: { archived: false } } } },
      },
    });
    return workspaces.map((workspace) => ({
      ...this.toShared(workspace),
      conversationCount: workspace._count.conversations,
    }));
  }

  async get(userId: string, id: string): Promise<Workspace> {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id, userId },
    });
    if (!workspace) {
      throw new NotFoundException(this.i18n.t('workspace.notFound'));
    }
    return this.toShared(workspace);
  }

  /**
   * Validates the requested name, creates `$OTEAM_HOME/<userId>/<name>`, and
   * persists the row. Duplicate names are a 400; filesystem/database failures
   * are a 500 with an i18n message.
   */
  async create(userId: string, rawName: string): Promise<Workspace> {
    const name = this.normalizeName(rawName);

    // Reject duplicates before touching the filesystem so a failed request has
    // no side effects. The unique constraint below still guards the race.
    const existing = await this.prisma.workspace.findUnique({
      where: { userId_name: { userId, name } },
    });
    if (existing) {
      throw new BadRequestException(this.i18n.t('workspace.duplicateName'));
    }

    const path = join(getUserHome(userId), name);
    try {
      await mkdir(path, { recursive: true, mode: 0o700 });
      // A pre-existing symlink at this name would silently redirect the
      // workspace outside the user home; reject anything not a real directory.
      await verifyRootInside(userId, path);
    } catch (err) {
      throw new InternalServerErrorException(
        this.i18n.t('workspace.createFailed', {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    }

    try {
      const workspace = await this.prisma.workspace.create({
        data: { userId, name, path },
      });
      return this.toShared(workspace);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new BadRequestException(this.i18n.t('workspace.duplicateName'));
      }
      throw new InternalServerErrorException(
        this.i18n.t('workspace.createFailed', {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  /**
   * Renames a workspace (row + directory). The row is only updated after the
   * directory move succeeds; if the DB write then fails the move is reverted so
   * disk and database stay consistent. Renaming to the current name is a no-op.
   */
  async rename(
    userId: string,
    id: string,
    rawName: string,
  ): Promise<Workspace> {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id, userId },
    });
    if (!workspace) {
      throw new NotFoundException(this.i18n.t('workspace.notFound'));
    }

    const name = this.normalizeName(rawName);
    if (name === workspace.name) {
      return this.toShared(workspace);
    }

    // A duplicate name is rejected before touching the filesystem.
    const existing = await this.prisma.workspace.findUnique({
      where: { userId_name: { userId, name } },
    });
    if (existing) {
      throw new BadRequestException(this.i18n.t('workspace.duplicateName'));
    }

    let oldPath = workspace.path;
    try {
      oldPath = await verifyRootInside(userId, workspace.path);
    } catch {
      // Missing or symlinked directory: rename the row only, never move through it.
    }
    const newPath = join(getUserHome(userId), name);
    const fail: (err: unknown) => never = (err) => {
      throw new InternalServerErrorException(
        this.i18n.t('workspace.renameFailed', {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    };

    // Never clobber an existing directory (registered or orphaned).
    if (await this.pathExists(newPath, fail)) {
      throw new BadRequestException(this.i18n.t('workspace.duplicateName'));
    }

    let moved = false;
    if (newPath !== oldPath && (await this.pathExists(oldPath, fail))) {
      try {
        await rename(oldPath, newPath);
        moved = true;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'EEXIST' || code === 'ENOTEMPTY' || code === 'EPERM') {
          throw new BadRequestException(this.i18n.t('workspace.duplicateName'));
        }
        fail(err);
      }
    }

    try {
      const updated = await this.prisma.workspace.update({
        where: { id: workspace.id },
        data: { name, path: newPath },
        include: {
          _count: { select: { conversations: { where: { archived: false } } } },
        },
      });
      return {
        ...this.toShared(updated),
        conversationCount: updated._count.conversations,
      };
    } catch (err) {
      if (moved) {
        // Best effort: put the directory back so disk matches the unchanged row.
        try {
          await rename(newPath, oldPath);
        } catch {
          // The 500 below covers the failure; the row still points at its path.
        }
      }
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new BadRequestException(this.i18n.t('workspace.duplicateName'));
      }
      fail(err);
    }
  }

  /**
   * Saves an uploaded composer attachment into the workspace directory. The
   * browser no longer keeps the file payload in the chat request; the agent
   * receives its absolute path in the prompt and can read it with its tools.
   */
  async saveFile(
    userId: string,
    id: string,
    file: UploadedWorkspaceFile | undefined,
  ): Promise<WorkspaceFile> {
    if (file === undefined || file.buffer.length === 0) {
      throw new BadRequestException(this.i18n.t('workspace.fileRequired'));
    }
    if (file.size > WORKSPACE_FILE_MAX_BYTES) {
      throw new BadRequestException(this.i18n.t('workspace.fileTooLarge'));
    }

    const workspace = await this.prisma.workspace.findFirst({
      where: { id, userId },
    });
    if (!workspace) {
      throw new NotFoundException(this.i18n.t('workspace.notFound'));
    }

    const safeName = this.safeFileName(file.originalname);
    let directory: FileHandle | undefined;
    try {
      directory = (await openWorkspaceRootHandle(userId, workspace.path)).handle;
      const savedName = await this.writeUniqueFile(directory, safeName, file.buffer);
      const rootPath = await canonicalPathForHandle(directory);
      return {
        name: savedName,
        path: join(rootPath, savedName),
        size: file.size,
        mediaType: file.mimetype || 'application/octet-stream',
      };
    } catch (err) {
      throw new InternalServerErrorException(
        this.i18n.t('workspace.uploadFailed', {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      await directory?.close().catch(() => undefined);
    }
  }

  /** Strips path separators and control characters from a filename. */
  private sanitizeFileName(rawName: string): string {
    const base = basename(rawName)
      .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
      .trim()
      .slice(0, 120);
    const name = base === '' || base === '.' || base === '..' ? 'file' : base;
    return name.startsWith('.') ? `file${name}` : name;
  }

  /** Multipart filenames from busboy may be latin1-encoded UTF-8 bytes. */
  private safeFileName(rawName: string): string {
    const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
    const normalized = decoded.includes('\uFFFD') ? rawName : decoded;
    return this.sanitizeFileName(normalized);
  }

  /** Resolve a workspace file for HTTP delivery, with strict name validation. */
  async getFile(
    userId: string,
    id: string,
    rawName: string,
  ): Promise<{ stream: ReadStream; name: string; mediaType: string; size: number }> {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id, userId },
    });
    if (!workspace) {
      throw new NotFoundException(this.i18n.t('workspace.notFound'));
    }
    const name = this.sanitizeFileName(rawName);
    if (name !== basename(rawName) || name !== rawName) {
      throw new NotFoundException(this.i18n.t('workspace.fileRequired'));
    }
    try {
      return this.streamOpenedFile(await this.openWorkspaceRelativeFile(userId, workspace.path, name));
    } catch {
      throw new NotFoundException(this.i18n.t('workspace.fileRequired'));
    }
  }

  /** Resolve a nested workspace-relative path for HTTP delivery/preview. */
  async resolveFilePath(
    userId: string,
    id: string,
    rawPath: string,
  ): Promise<{ stream: ReadStream; name: string; relativePath: string; mediaType: string; size: number }> {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id, userId },
    });
    if (!workspace) {
      throw new NotFoundException(this.i18n.t('workspace.notFound'));
    }
    try {
      return this.streamOpenedFile(await this.openWorkspaceRelativeFile(userId, workspace.path, rawPath));
    } catch {
      throw new NotFoundException(this.i18n.t('workspace.fileRequired'));
    }
  }

  /** Resolve a user-home-relative path for HTTP delivery/preview. */
  async resolveHomeFilePath(
    userId: string,
    rawPath: string,
  ): Promise<{ stream: ReadStream; name: string; relativePath: string; mediaType: string; size: number }> {
    try {
      return this.streamOpenedFile(await this.openHomeRelativeFile(userId, rawPath));
    } catch {
      throw new NotFoundException(this.i18n.t('home.pathInvalid'));
    }
  }

  private async openWorkspaceFile(
    userId: string,
    id: string,
    rawPath: string,
  ): Promise<OpenedWorkspaceFile> {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id, userId },
    });
    if (!workspace) {
      throw new NotFoundException(this.i18n.t('workspace.notFound'));
    }
    try {
      return await this.openWorkspaceRelativeFile(userId, workspace.path, rawPath);
    } catch (err) {
      if (err instanceof NotFoundException) throw err;
      throw new NotFoundException(this.i18n.t('workspace.fileRequired'));
    }
  }

  private async openHomeFile(userId: string, rawPath: string): Promise<OpenedWorkspaceFile> {
    try {
      return await this.openHomeRelativeFile(userId, rawPath);
    } catch (err) {
      if (err instanceof NotFoundException) throw err;
      throw new NotFoundException(this.i18n.t('home.pathInvalid'));
    }
  }

  private async openWorkspaceRelativeFile(
    userId: string,
    workspacePath: string,
    rawPath: string,
  ): Promise<OpenedWorkspaceFile> {
    const root = await openWorkspaceRootHandle(userId, workspacePath);
    try {
      return await this.openFileUnderRoot(root.handle, rawPath);
    } finally {
      await root.handle.close().catch(() => undefined);
    }
  }

  private async openHomeRelativeFile(userId: string, rawPath: string): Promise<OpenedWorkspaceFile> {
    await this.ensureUserHomeRoot(userId);
    const root = await openUserHomeHandle(userId);
    try {
      return await this.openFileUnderRoot(root.handle, rawPath);
    } finally {
      await root.handle.close().catch(() => undefined);
    }
  }

  private async openFileUnderRoot(root: FileHandle, rawPath: string): Promise<OpenedWorkspaceFile> {
    if (rawPath === '' || rawPath.includes('\u0000')) {
      throw new Error('file path required');
    }
    const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const opened = await openExistingFileAt(root, normalized);
    return {
      handle: opened.handle,
      name: opened.name,
      relativePath: opened.relativePath,
      mediaType: fileMimeType(opened.name),
      size: opened.size,
    };
  }

  private streamOpenedFile(file: OpenedWorkspaceFile): {
    stream: ReadStream;
    name: string;
    relativePath: string;
    mediaType: string;
    size: number;
  } {
    try {
      return {
        stream: file.handle.createReadStream({ autoClose: true }),
        name: file.name,
        relativePath: file.relativePath,
        mediaType: file.mediaType,
        size: file.size,
      };
    } catch (err) {
      void file.handle.close().catch(() => undefined);
      throw err;
    }
  }

  /**
   * Lists one workspace directory for the browse dialog. Symlinks are skipped
   * and the resolved directory must stay inside the workspace root.
   */
  async listDirectory(
    userId: string,
    id: string,
    rawPath: string,
  ): Promise<WorkspaceDirListing> {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id, userId },
    });
    if (!workspace) {
      throw new NotFoundException(this.i18n.t('workspace.notFound'));
    }
    let root: FileHandle | undefined;
    try {
      root = (await openWorkspaceRootHandle(userId, workspace.path)).handle;
      return await this.listDirectoryUnderRoot(root, rawPath);
    } catch {
      throw new NotFoundException(this.i18n.t('workspace.fileRequired'));
    } finally {
      await root?.close().catch(() => undefined);
    }
  }

  /** Lists one directory under the user's home (`$OTEAM_HOME/<userId>`). */
  async listHomeDirectory(
    userId: string,
    rawPath: string,
  ): Promise<WorkspaceDirListing> {
    let root: FileHandle | undefined;
    try {
      await this.ensureUserHomeRoot(userId);
      root = (await openUserHomeHandle(userId)).handle;
      return await this.listDirectoryUnderRoot(root, rawPath);
    } catch {
      throw new NotFoundException(this.i18n.t('home.pathInvalid'));
    } finally {
      await root?.close().catch(() => undefined);
    }
  }

  private async listDirectoryUnderRoot(
    root: FileHandle,
    rawPath: string,
  ): Promise<WorkspaceDirListing> {
    const opened = await openExistingDirectoryAt(root, rawPath);
    try {
      const listed = await readDirectoryHandle(opened.handle);
      const entries: WorkspaceDirEntry[] = [];
      for (const entry of listed) {
        if (entry.isSymbolicLink()) continue;
        let size = 0;
        let mtimeMs = 0;
        let createdAtMs = 0;
        let isDir = false;
        try {
          const info = await lstatChild(opened.handle, entry.name);
          if (info.isSymbolicLink()) continue;
          isDir = info.isDirectory();
          if (!isDir && !info.isFile()) continue;
          size = isDir ? 0 : info.size;
          mtimeMs = info.mtimeMs;
          createdAtMs = info.birthtimeMs > 0 ? info.birthtimeMs : info.ctimeMs;
        } catch {
          continue;
        }
        const rel = opened.relativePath === ''
          ? entry.name
          : `${opened.relativePath}/${entry.name}`;
        entries.push({
          name: entry.name,
          path: rel,
          kind: isDir ? 'dir' : 'file',
          size,
          mtimeMs,
          createdAtMs,
        });
      }
      entries.sort((left, right) =>
        left.kind === right.kind
          ? left.name.localeCompare(right.name)
          : left.kind === 'dir' ? -1 : 1,
      );
      return {
        path: opened.relativePath,
        entries: entries.slice(0, DIR_LISTING_MAX_ENTRIES),
        truncated: entries.length > DIR_LISTING_MAX_ENTRIES,
      };
    } finally {
      await opened.handle.close().catch(() => undefined);
    }
  }

  /** Serve an office document as a generated PDF for the right-side preview. */
  async previewOffice(
    userId: string,
    id: string,
    rawPath: string,
  ): Promise<{ buffer: Buffer; name: string; mediaType: string }> {
    const file = await this.openWorkspaceFile(userId, id, rawPath);
    return this.previewOfficeFile(file);
  }

  /** Serve an office document under the user's home as a generated PDF. */
  async previewHomeOffice(
    userId: string,
    rawPath: string,
  ): Promise<{ buffer: Buffer; name: string; mediaType: string }> {
    const file = await this.openHomeFile(userId, rawPath);
    return this.previewOfficeFile(file);
  }

  private async previewOfficeFile(file: OpenedWorkspaceFile): Promise<{
    buffer: Buffer;
    name: string;
    mediaType: string;
  }> {
    let tempDirectory: string | undefined;
    try {
      if (!isOfficeFile(file.name)) {
        throw new BadRequestException(this.i18n.t('workspace.fileRequired'));
      }
      tempDirectory = await mkdtemp(join(tmpdir(), 'oteam-preview-'));
      // Copy from the already-opened fd so LibreOffice never re-resolves a
      // user-controlled path that could be swapped for a host symlink.
      const snapshot = join(tempDirectory, `source${extname(file.name)}`);
      await pipeline(
        file.handle.createReadStream({ autoClose: false }),
        createWriteStream(snapshot, { flags: 'wx', mode: 0o600 }),
      );
      const profile = pathToFileURL(join(tempDirectory, 'profile')).href;
      await execFileAsync(
        LIBREOFFICE_BIN,
        [
          '--headless',
          '--norestore',
          '--convert-to',
          'pdf',
          `-env:UserInstallation=${profile}`,
          '--outdir',
          tempDirectory,
          snapshot,
        ],
        { timeout: 30_000 },
      );
      const generated = (await readdir(tempDirectory)).find((name) =>
        name.toLowerCase().endsWith('.pdf'),
      );
      if (generated === undefined) throw new Error('no PDF produced');
      return {
        buffer: await readFile(join(tempDirectory, generated)),
        name: `${basename(file.name, extname(file.name))}.pdf`,
        mediaType: 'application/pdf',
      };
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new InternalServerErrorException(
        this.i18n.t('workspace.uploadFailed', {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      await file.handle.close().catch(() => undefined);
      if (tempDirectory !== undefined) {
        await rm(tempDirectory, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }

  /** Writes with O_EXCL and appends `-1`, `-2`, ... on name collisions. */
  private async writeUniqueFile(
    directory: FileHandle,
    name: string,
    buffer: Buffer,
  ): Promise<string> {
    const extension = extname(name);
    const stem = extension === '' ? name : name.slice(0, -extension.length);
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      const candidate = attempt === 0 ? name : `${stem}-${attempt}${extension}`;
      try {
        await writeFileExclusiveAt(directory, candidate, buffer);
        return candidate;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw err;
      }
    }
    throw new Error('could not allocate a unique file name');
  }

  /**
   * Deletes the workspace row only. The directory on disk is intentionally
   * kept (conversations stay alive as ungrouped via `onDelete: SetNull`).
   */
  async remove(userId: string, id: string): Promise<{ ok: true }> {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id, userId },
    });
    if (!workspace) {
      throw new NotFoundException(this.i18n.t('workspace.notFound'));
    }

    try {
      await this.prisma.workspace.delete({ where: { id: workspace.id } });
    } catch (err) {
      throw new InternalServerErrorException(
        this.i18n.t('workspace.deleteFailed', {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    }
    return { ok: true };
  }

  /** Ensures the user home exists as a real directory. */
  private async ensureUserHomeRoot(userId: string): Promise<void> {
    const home = getUserHome(userId);
    try {
      await lstat(home);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      await mkdir(home, { recursive: true, mode: 0o700 });
    }
  }

  /** True when the path exists; non-ENOENT stat errors become a 500. */
  private async pathExists(
    path: string,
    fail: (err: unknown) => never,
  ): Promise<boolean> {
    try {
      await stat(path);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
      return fail(err);
    }
  }

  /** Maps a Prisma row to the shared wire shape (ISO timestamps). */
  private toShared(workspace: WorkspaceRow): Workspace {
    return {
      id: workspace.id,
      userId: workspace.userId,
      name: workspace.name,
      path: workspace.path,
      createdAt: workspace.createdAt.toISOString(),
      updatedAt: workspace.updatedAt.toISOString(),
    };
  }

  /**
   * Trims and validates a workspace name: 1..64 chars, no path separators,
   * no parent traversal, no NUL bytes, not absolute, no leading dot (hidden
   * or special entries). Throws a 400 with the `workspace.invalidName` key.
   */
  private normalizeName(rawName: string): string {
    const name = rawName.trim();
    const invalid = (): never => {
      throw new BadRequestException(this.i18n.t('workspace.invalidName'));
    };

    if (
      name.length === 0 ||
      name.length > WORKSPACE_NAME_MAX_LENGTH ||
      name.includes('/') ||
      name.includes('\\') ||
      name.includes('\0') ||
      name.includes('..') ||
      name.startsWith('.') ||
      isAbsolute(name)
    ) {
      invalid();
    }
    return name;
  }
}
