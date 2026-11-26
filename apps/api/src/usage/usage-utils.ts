import { createHash } from 'node:crypto';
import type { TokenUsage } from '@oteam/shared';

const UNKNOWN_PROVIDER = '__unknown__';
const UNKNOWN_MODEL = '__unknown__';

export interface UsageSelectionSnapshot {
  providerKey: string;
  providerName: string;
  modelId: string;
  modelName: string;
}

export function sanitizeUsage(value?: Partial<TokenUsage> | null): TokenUsage {
  const token = (input: unknown): number => {
    if (typeof input !== 'number' || !Number.isFinite(input) || input <= 0) return 0;
    return Math.floor(input);
  };
  const inputTokens = token(value?.inputTokens);
  const outputTokens = token(value?.outputTokens);
  const cacheReadTokens = token(value?.cacheReadTokens);
  const totalTokens = token(value?.totalTokens) ||
    inputTokens + outputTokens + cacheReadTokens;
  return { inputTokens, outputTokens, cacheReadTokens, totalTokens };
}

export function selectionSnapshot(selection?: {
  providerKey: string;
  name: string;
  modelId: string;
  models: { id: string; name: string }[];
} | null): UsageSelectionSnapshot | null {
  if (!selection) return null;
  const modelName = selection.models.find(
    (model) => model.id === selection.modelId || model.name === selection.modelId,
  )?.name ?? selection.modelId;
  return {
    providerKey: selection.providerKey,
    providerName: selection.name || selection.providerKey,
    modelId: selection.modelId,
    modelName,
  };
}

export function usageGroupKey(kind: 'provider' | 'model', selection: UsageSelectionSnapshot | null): string {
  if (selection === null) {
    return kind === 'provider' ? UNKNOWN_PROVIDER : UNKNOWN_MODEL;
  }
  if (kind === 'provider') return selection.providerKey;
  return `${selection.providerKey}\u0000${selection.modelId}`;
}

export function historicalUsageRecordKey(userId: string, trace: string): string {
  const digest = createHash('sha256').update(trace).digest('hex').slice(0, 24);
  return `backfill:${userId}:${digest}`;
}

function numeric(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : null;
}

export function normalizeProviderUsage(protocol: string, value: unknown): Partial<TokenUsage> | undefined {
  const usage = object(value);
  if (usage === null) return undefined;
  let inputTokens = numeric(usage.inputTokens);
  let outputTokens = numeric(usage.outputTokens);
  let cacheReadTokens = numeric(usage.cacheReadTokens);
  if (protocol === 'anthropic-messages') {
    inputTokens = numeric(usage.input_tokens) || inputTokens;
    outputTokens = numeric(usage.output_tokens) || outputTokens;
    cacheReadTokens = numeric(usage.cache_read_input_tokens) || cacheReadTokens;
    inputTokens += numeric(usage.cache_creation_input_tokens);
  } else if (protocol === 'openai-responses') {
    inputTokens = numeric(usage.input_tokens) || inputTokens;
    outputTokens = numeric(usage.output_tokens) || outputTokens;
    cacheReadTokens = numeric(object(usage.input_tokens_details)?.cached_tokens) || cacheReadTokens;
  } else {
    inputTokens = numeric(usage.prompt_tokens) || inputTokens;
    outputTokens = numeric(usage.completion_tokens) || outputTokens;
    cacheReadTokens = numeric(object(usage.prompt_tokens_details)?.cached_tokens) || cacheReadTokens;
  }
  const totalTokens = numeric(usage.total_tokens ?? usage.totalTokens) ||
    inputTokens + outputTokens + cacheReadTokens;
  return { inputTokens, outputTokens, cacheReadTokens, totalTokens };
}

export function parseHistoricalTimestamp(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value !== 'string' || value.trim() === '') return null;
  const text = value.trim();
  if (/^\d+$/.test(text)) {
    const numeric = Number(text);
    const date = new Date(numeric);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}
