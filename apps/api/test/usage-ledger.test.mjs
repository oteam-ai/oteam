import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UsageService } from '../src/usage/usage.service.ts';
import {
  historicalUsageRecordKey,
  normalizeProviderUsage,
  parseHistoricalTimestamp,
  sanitizeUsage,
} from '../src/usage/usage-utils.ts';

function ledgerFixture() {
  const records = new Map();
  const prisma = {
    usageRecord: {
      async upsert({ where, create, update }) {
        const key = where.recordKey;
        if (records.has(key)) Object.assign(records.get(key), update);
        else records.set(key, { ...create });
        return records.get(key);
      },
    },
    message: { async findMany() { return []; } },
  };
  return { prisma, records, service: new UsageService(prisma) };
}

const selection = {
  providerKey: 'openai',
  providerName: 'OpenAI',
  modelId: 'gpt-test',
  modelName: 'GPT Test',
};

test('sanitizeUsage rejects invalid values and derives a missing total', () => {
  assert.deepEqual(sanitizeUsage({
    inputTokens: 10.8,
    outputTokens: -4,
    cacheReadTokens: Number.NaN,
  }), { inputTokens: 10, outputTokens: 0, cacheReadTokens: 0, totalTokens: 10 });
  assert.deepEqual(sanitizeUsage({ totalTokens: 99.9 }), {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    totalTokens: 99,
  });
});

test('turn snapshots overwrite the same record instead of accumulating', async () => {
  const { service, records } = ledgerFixture();
  const base = {
    turnKey: 'turn-1',
    userId: 'user-1',
    conversationId: 'conversation-1',
    selection,
  };
  await service.recordTurnUsage({ ...base, status: 'running', usage: { inputTokens: 5, outputTokens: 5, totalTokens: 10 } });
  await service.recordTurnUsage({ ...base, status: 'completed', assistantMessageId: 'message-1', usage: { inputTokens: 8, outputTokens: 7, totalTokens: 15 } });
  assert.equal(records.size, 1);
  assert.deepEqual(records.get('turn:turn-1'), {
    recordKey: 'turn:turn-1',
    userId: 'user-1',
    conversationId: 'conversation-1',
    assistantMessageId: 'message-1',
    kind: 'turn',
    source: 'live',
    billable: true,
    status: 'completed',
    occurredAt: records.get('turn:turn-1').occurredAt,
    providerKey: 'openai',
    providerName: 'OpenAI',
    modelId: 'gpt-test',
    modelName: 'GPT Test',
    inputTokens: 8,
    outputTokens: 7,
    cacheReadTokens: 0,
    totalTokens: 15,
  });
});

test('title usage is an independent billable record', async () => {
  const { service, records } = ledgerFixture();
  await service.recordTitleUsage({
    conversationId: 'conversation-1',
    userId: 'user-1',
    selection,
    usage: { inputTokens: 20, outputTokens: 2, totalTokens: 22 },
  });
  assert.equal(records.get('title:conversation-1').kind, 'title');
  assert.equal(records.get('title:conversation-1').billable, true);
  assert.equal(records.get('title:conversation-1').totalTokens, 22);
});

test('provider usage formats map into the shared token shape', () => {
  assert.deepEqual(normalizeProviderUsage('anthropic-messages', {
    input_tokens: 10,
    output_tokens: 3,
    cache_read_input_tokens: 4,
    cache_creation_input_tokens: 2,
  }), { inputTokens: 12, outputTokens: 3, cacheReadTokens: 4, totalTokens: 19 });
  assert.deepEqual(normalizeProviderUsage('openai-responses', {
    input_tokens: 8,
    output_tokens: 2,
    input_tokens_details: { cached_tokens: 3 },
  }), { inputTokens: 8, outputTokens: 2, cacheReadTokens: 3, totalTokens: 13 });
  assert.deepEqual(normalizeProviderUsage('openai-chat', {
    prompt_tokens: 7,
    completion_tokens: 2,
    prompt_tokens_details: { cached_tokens: 1 },
  }), { inputTokens: 7, outputTokens: 2, cacheReadTokens: 1, totalTokens: 10 });
});

test('historical timestamps accept ISO dates and epoch milliseconds', () => {
  assert.equal(parseHistoricalTimestamp('1767225600000')?.toISOString(), '2026-01-01T00:00:00.000Z');
  assert.equal(parseHistoricalTimestamp('2026-01-01T00:00:00.000Z')?.toISOString(), '2026-01-01T00:00:00.000Z');
  assert.equal(parseHistoricalTimestamp('not-a-date'), null);
});

test('backfill deduplicates copied traces and excludes them from quota billing', async () => {
  const now = new Date('2026-03-01T00:00:00.000Z');
  const trace = JSON.stringify({ usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } });
  const old = new Date(now.getTime() - 120 * 86_400_000).toISOString();
  const messages = [
    { id: 'm1', conversationId: 'c1', createdAt: String(now.getTime() - 86_400_000), trace, conversation: { userId: 'u1' } },
    { id: 'm2', conversationId: 'c2', createdAt: new Date(now.getTime() - 2 * 86_400_000), trace, conversation: { userId: 'u1' } },
    { id: 'm3', conversationId: 'c3', createdAt: old, trace, conversation: { userId: 'u1' } },
  ];
  const { prisma, records, service } = ledgerFixture();
  prisma.message.findMany = async () => messages;
  await service.backfillLast90Days(now);
  assert.equal(records.size, 1);
  const [record] = records.values();
  assert.equal(record.recordKey, historicalUsageRecordKey('u1', trace));
  assert.equal(record.kind, 'backfill');
  assert.equal(record.source, 'backfill');
  assert.equal(record.billable, false);
  assert.equal(record.providerKey, null);
  assert.equal(record.modelId, null);
});
