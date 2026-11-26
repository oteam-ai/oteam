import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { USAGE_UNKNOWN_MODEL, USAGE_UNKNOWN_PROVIDER } from '@oteam/shared';
import { UsageQueryService } from '../src/usage/usage-query.service.ts';
import { resolveUsageRange } from '../src/usage/usage-range.ts';

function record(overrides = {}) {
  const now = new Date();
  return {
    occurredAt: now,
    userId: 'u1',
    providerKey: 'openai',
    providerName: 'OpenAI',
    modelId: 'gpt-test',
    modelName: 'GPT Test',
    inputTokens: 10,
    outputTokens: 4,
    cacheReadTokens: 2,
    totalTokens: 16,
    billable: true,
    source: 'live',
    user: { name: 'One', email: 'one@example.test' },
    ...overrides,
  };
}

function queryFixture(records) {
  const calls = { findMany: [], aggregates: [], users: [] };
  const quotas = new Map();
  const prisma = {
    usageRecord: {
      async findMany({ where, select }) {
        calls.findMany.push({ where, select });
        return records.filter((item) => {
          if (where.occurredAt !== undefined && !(item.occurredAt >= where.occurredAt.gte && item.occurredAt < where.occurredAt.lt)) return false;
          if (where.userId && item.userId !== where.userId) return false;
          if (where.providerKey === null && item.providerKey !== null) return false;
          if (typeof where.providerKey === 'string' && item.providerKey !== where.providerKey) return false;
          if (where.modelId === null && item.modelId !== null) return false;
          if (typeof where.modelId === 'string' && item.modelId !== where.modelId) return false;
          return true;
        });
      },
      async aggregate({ where }) {
        calls.aggregates.push(where);
        return { _sum: { totalTokens: 25 } };
      },
    },
    user: {
      async findMany({ where, select, include }) {
        calls.users.push({ where, select, include });
        const user = { id: 'u1', name: 'One', email: 'one@example.test' };
        return include?.usageRecords
          ? [{ ...user, tokenQuota: quotas.get(user.id) ?? null, usageRecords: [] }]
          : [user];
      },
      async findUnique({ where }) {
        return where.id === 'missing' ? null : { id: where.id };
      },
    },
    userTokenQuota: {
      async findUnique({ where }) { return quotas.get(where.userId) ?? null; },
      async upsert({ where, create, update }) {
        const value = { ...create, ...update };
        quotas.set(where.userId, value);
        return value;
      },
    },
  };
  const i18n = { t(key) { return key; } };
  return { service: new UsageQueryService(prisma, i18n), calls, quotas };
}

test('ordinary users are forced to their own records and receive a zero-filled series', async () => {
  const { service, calls } = queryFixture([
    record(),
    record({ userId: 'u2', totalTokens: 100, user: { name: 'Two', email: 'two@example.test' } }),
  ]);
  const result = await service.query({ id: 'u1', isAdmin: false }, {
    range: 'today',
    userId: 'u2',
    groupBy: 'provider',
  });
  assert.equal(calls.findMany[0].where.userId, 'u1');
  assert.equal(result.totals.totalTokens, 16);
  assert.equal(result.totals.billableTokens, 16);
  assert.equal(result.daily.length, 1);
  assert.equal(result.groups[0].label, 'OpenAI');
  assert.equal(result.quota.maxTokens, null);
});

test('today returns 24 hourly buckets and aggregates groups by hour', async () => {
  const range = resolveUsageRange('today');
  const firstHour = new Date(range.from.getTime() + 60 * 60 * 1000);
  const secondHour = new Date(range.from.getTime() + 2 * 60 * 60 * 1000);
  const { service } = queryFixture([
    record({ occurredAt: firstHour, totalTokens: 5 }),
    record({ occurredAt: secondHour, totalTokens: 7 }),
  ]);
  const result = await service.query({ id: 'u1', isAdmin: false }, {
    range: 'today',
    groupBy: 'provider',
  });
  assert.equal(result.hourly.length, 24);
  assert.equal(result.hourly[1].totalTokens, 5);
  assert.equal(result.hourly[2].totalTokens, 7);
  assert.equal(result.groups[0].points.length, 24);
  assert.equal(result.groups[0].points[1].totalTokens, 5);
  assert.equal(result.groups[0].points[2].totalTokens, 7);
});

test('yesterday returns 24 zero-filled hourly buckets without data', async () => {
  const { service } = queryFixture([]);
  const result = await service.query({ id: 'u1', isAdmin: false }, { range: 'yesterday' });
  assert.equal(result.hourly.length, 24);
  assert.equal(result.hourly[0].date.endsWith('T00:00'), true);
  assert.equal(result.hourly.at(-1).date.endsWith('T23:00'), true);
  assert.equal(result.hourly.every((point) => point.totalTokens === 0), true);
  assert.equal(result.daily.length, 1);
});

test('backfilled usage is visible but excluded from billable totals', async () => {
  const { service } = queryFixture([
    record({ source: 'backfill', billable: false, providerKey: null, modelId: null }),
  ]);
  const result = await service.query({ id: 'u1', isAdmin: false }, { range: 'today' });
  assert.equal(result.totals.totalTokens, 16);
  assert.equal(result.totals.billableTokens, 0);
});

test('admin filters, grouping, and selected-user quota are supported', async () => {
  const { service, quotas } = queryFixture([record(), record({ userId: 'u2', providerKey: 'anthropic', modelId: 'claude', user: { name: 'Two', email: 'two@example.test' } })]);
  quotas.set('u2', { userId: 'u2', maxTokens: 1000 });
  const result = await service.query({ id: 'admin', isAdmin: true }, {
    range: 'today',
    userId: 'u2',
    groupBy: 'model',
  });
  assert.equal(result.totals.totalTokens, 16);
  assert.equal(result.groups[0].key, 'anthropic\u0000claude');
  assert.equal(result.quota.maxTokens, 1000);
  assert.equal(result.quota.remainingTokens, 975);
});

test('day grouping keeps the daily series without creating model groups', async () => {
  const { service } = queryFixture([record()]);
  const result = await service.query({ id: 'admin', isAdmin: true }, {
    range: 'today',
    groupBy: 'day',
  });
  assert.equal(result.daily.length, 1);
  assert.deepEqual(result.groups, []);
});

test('unknown provider and model filters map to null fields', async () => {
  const { service, calls } = queryFixture([record({ providerKey: null, modelId: null })]);
  await service.query({ id: 'admin', isAdmin: true }, {
    range: 'today',
    providerKey: USAGE_UNKNOWN_PROVIDER,
    modelId: USAGE_UNKNOWN_MODEL,
  });
  assert.equal(calls.findMany[0].where.providerKey, null);
  assert.equal(calls.findMany[0].where.modelId, null);
});

test('options expose only display fields and never provider credentials', async () => {
  const { service } = queryFixture([record()]);
  const result = await service.options({ id: 'u1', isAdmin: false });
  assert.deepEqual(Object.keys(result.providers[0]).sort(), ['key', 'models', 'name']);
  assert.equal(JSON.stringify(result).includes('apiKey'), false);
  assert.equal(JSON.stringify(result).includes('baseUrl'), false);
  assert.equal('users' in result, false);
});

test('quota routes require admin and validate the target user', async () => {
  const { service } = queryFixture([]);
  await assert.rejects(service.quotas({ id: 'u1', isAdmin: false }), ForbiddenException);
  await assert.rejects(service.setQuota({ id: 'u1', isAdmin: false }, 'u1', 0), ForbiddenException);
  await assert.rejects(service.setQuota({ id: 'admin', isAdmin: true }, 'missing', 0), NotFoundException);
  const saved = await service.setQuota({ id: 'admin', isAdmin: true }, 'u1', 0);
  assert.equal(saved.maxTokens, 0);
});
