import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { ModelDefinition } from '@oteam/shared';
import type { FetchProviderModelsDto, UpdateModelProviderDto } from './dto';

interface ModelProviderRow {
  key: string;
  name: string;
  custom: boolean;
  protocol: string;
  verified: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  models: string;
  enabled: boolean;
  updatedAt: Date;
}

export interface PublicModelProvider {
  key: string;
  name: string;
  custom: boolean;
  protocol: string;
  verified: boolean;
  /** Admin settings only; '' for non-admins (chat picker doesn't need it). */
  baseUrl: string;
  /** Plaintext only for admins (settings editing); '' for everyone else. */
  apiKey: string;
  hasApiKey: boolean;
  model: string;
  models: ModelDefinition[];
  enabled: boolean;
  updatedAt: string;
}

@Injectable()
export class ModelProvidersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(viewerIsAdmin: boolean): Promise<PublicModelProvider[]> {
    // Non-admins only get the enabled providers the chat picker needs;
    // disabled providers and connection details stay in the admin settings.
    const rows = await this.prisma.modelProvider.findMany({
      where: viewerIsAdmin ? undefined : { enabled: true },
      orderBy: { key: 'asc' },
    });
    return rows.map((row) => this.toPublic(row, viewerIsAdmin));
  }

  async update(
    key: string,
    dto: UpdateModelProviderDto,
  ): Promise<PublicModelProvider> {
    const data: {
      name?: string;
      custom?: boolean;
      protocol?: string;
      verified?: boolean;
      baseUrl?: string;
      apiKey?: string;
      model?: string;
      models?: string;
      enabled?: boolean;
    } = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.custom !== undefined) data.custom = dto.custom;
    if (dto.protocol !== undefined) data.protocol = dto.protocol;
    if (dto.verified !== undefined) data.verified = dto.verified;
    if (dto.baseUrl !== undefined) data.baseUrl = dto.baseUrl;
    if (dto.apiKey !== undefined) data.apiKey = dto.apiKey;
    if (dto.model !== undefined) data.model = dto.model;
    if (dto.models !== undefined) {
      data.models = JSON.stringify(this.normalizeModels(dto.models));
    }
    if (dto.enabled !== undefined) data.enabled = dto.enabled;

    const row = await this.prisma.modelProvider.upsert({
      where: { key },
      update: data,
      create: { key, ...data },
    });
    return this.toPublic(row, true);
  }

  async fetchModels(dto: FetchProviderModelsDto): Promise<string[]> {
    const rawBase = dto.baseUrl.trim();
    let base: URL;
    try {
      base = new URL(rawBase);
    } catch {
      throw new BadRequestException('Invalid base URL');
    }
    if (base.protocol !== 'http:' && base.protocol !== 'https:') {
      throw new BadRequestException('Only http(s) base URLs are supported');
    }

    const endpoint = `${rawBase.replace(/\/+$/, '')}/models`;
    const headers: Record<string, string> = { accept: 'application/json' };
    const apiKey = dto.apiKey?.trim() ?? '';
    if (base.hostname.includes('anthropic.com')) {
      headers['anthropic-version'] = '2023-06-01';
      if (apiKey) headers['x-api-key'] = apiKey;
    } else if (apiKey) {
      headers.authorization = `Bearer ${apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) {
        const detail = text.slice(0, 200).trim();
        throw new BadRequestException(
          `Failed to fetch models (${response.status})${
            detail ? `: ${detail}` : ''
          }`,
        );
      }
      const payload = JSON.parse(text) as unknown;
      return this.extractModelIds(payload);
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const reason =
        error instanceof Error ? error.message : 'Unknown network error';
      throw new BadRequestException(`Failed to fetch models: ${reason}`);
    } finally {
      clearTimeout(timer);
    }
  }

  private extractModelIds(payload: unknown): string[] {
    const entries = Array.isArray(payload)
      ? payload
      : typeof payload === 'object' && payload !== null
        ? ((payload as { data?: unknown; models?: unknown }).data ??
          (payload as { models?: unknown }).models)
        : undefined;
    if (!Array.isArray(entries)) return [];
    const ids = entries
      .map((entry) => {
        if (typeof entry === 'string') return entry;
        if (typeof entry === 'object' && entry !== null) {
          const id = (entry as { id?: unknown; name?: unknown; model?: unknown })
            .id ??
            (entry as { name?: unknown }).name ??
            (entry as { model?: unknown }).model;
          return typeof id === 'string' ? id : null;
        }
        return null;
      })
      .filter((id): id is string => Boolean(id));
    return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
  }

  async remove(key: string): Promise<void> {
    await this.prisma.modelProvider.deleteMany({ where: { key } });
  }

  private parseModels(raw: string): ModelDefinition[] {
    try {
      return this.normalizeModels(JSON.parse(raw) as unknown);
    } catch {
      return [];
    }
  }

  private normalizeModels(raw: unknown): ModelDefinition[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((entry): ModelDefinition => {
        const source =
          typeof entry === 'string'
            ? { id: entry }
            : typeof entry === 'object' && entry !== null
              ? (entry as Record<string, unknown>)
              : {};
        const text = (value: unknown, max: number): string =>
          typeof value === 'string' ? value.slice(0, max) : '';
        const id = text(source.id, 200);
        const name = text(source.name, 200);
        return {
          id,
          name,
          contextWindow: text(source.contextWindow, 50),
          maxOutputTokens: text(source.maxOutputTokens, 50),
          inputText: source.inputText !== false,
          inputImage: source.inputImage === true,
          reasoning: source.reasoning === true,
        };
      })
      .filter((model) => model.id !== '' || model.name !== '');
  }

  private toPublic(row: ModelProviderRow, viewerIsAdmin: boolean): PublicModelProvider {
    return {
      key: row.key,
      name: row.name,
      custom: row.custom,
      protocol: row.protocol,
      verified: row.verified,
      baseUrl: viewerIsAdmin ? row.baseUrl : '',
      apiKey: viewerIsAdmin ? row.apiKey : '',
      hasApiKey: viewerIsAdmin ? row.apiKey !== '' : false,
      model: row.model,
      models: this.parseModels(row.models),
      enabled: row.enabled,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
