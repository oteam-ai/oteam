import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { QuotaService } from '../src/usage/quota.service.ts';
import { usageMonthBounds } from '../src/usage/usage-range.ts';

function quotaFixture(maxTokens, records = []) {
  const quota = maxTokens === undefined ? null : { userId: 'u1', maxTokens };
  const reservations = new Map();
  const tx = {
    usageReservation: {
      async deleteMany({ where }) {
        for (const [id, value] of reservations) {
          if (value.userId !== where.userId) continue;
          if (where.turnKey !== undefined && value.turnKey !== where.turnKey) continue;
          if (where.expiresAt?.lte !== undefined && value.expiresAt > where.expiresAt.lte) continue;
          reservations.delete(id);
        }
      },
      async findUnique({ where }) { return reservations.get(where.userId) ?? null; },
      async create({ data }) { reservations.set(data.userId, data); return data; },
    },
    userTokenQuota: { async findUnique() { return quota; } },
    usageRecord: {
      async aggregate({ where }) {
        const totalTokens = records
          .filter((record) => record.occurredAt >= where.occurredAt.gte && record.occurredAt < where.occurredAt.lt)
          .reduce((sum, record) => sum + record.totalTokens, 0);
        return { _sum: { totalTokens: records.length === 0 ? null : totalTokens } };
      },
    },
  };
  const prisma = {
    usageReservation: tx.usageReservation,
    async $transaction(callback) { return callback(tx); },
  };
  const i18n = { t(key) { return key; } };
  return { service: new QuotaService(prisma, i18n), reservations };
}

test('missing and null quotas are unlimited and do not reserve concurrency', async () => {
  for (const maxTokens of [undefined, null]) {
    const { service, reservations } = quotaFixture(maxTokens);
    await service.reserveTurn('u1', 'turn-1');
    assert.equal(reservations.size, 0);
  }
});

test('zero quota rejects even when no usage records exist', async () => {
  const { service, reservations } = quotaFixture(0);
  await assert.rejects(service.reserveTurn('u1', 'turn-1'), ForbiddenException);
  assert.equal(reservations.size, 0);
});

test('exactly exhausted quota rejects and a remaining balance reserves one turn', async () => {
  const exhausted = quotaFixture(100, [{ occurredAt: new Date(), totalTokens: 100 }]);
  await assert.rejects(exhausted.service.reserveTurn('u1', 'turn-1'), ForbiddenException);

  const available = quotaFixture(100, [{ occurredAt: new Date(), totalTokens: 40 }]);
  await available.service.reserveTurn('u1', 'turn-1');
  assert.equal(available.reservations.get('u1').turnKey, 'turn-1');
  await assert.rejects(available.service.reserveTurn('u1', 'turn-2'), ConflictException);
});

test('previous-month usage does not consume the current natural month', async () => {
  const { periodStart } = usageMonthBounds();
  const previousMonth = new Date(periodStart.getTime() - 86_400_000);
  const { service, reservations } = quotaFixture(100, [{ occurredAt: previousMonth, totalTokens: 100 }]);
  await service.reserveTurn('u1', 'turn-1');
  assert.equal(reservations.size, 1);
});

test('soft quota does not abort a reserved turn after it crosses the limit', async () => {
  const { service, reservations } = quotaFixture(10);
  await service.reserveTurn('u1', 'turn-1');
  assert.equal(reservations.size, 1);
  await service.reserveTurn('u2', 'turn-2');
  assert.equal(reservations.size, 2);
});

test('release removes only the matching reservation', async () => {
  const { service, reservations } = quotaFixture(100);
  await service.reserveTurn('u1', 'turn-1');
  await service.releaseTurn('u1', 'other-turn');
  assert.equal(reservations.size, 1);
  await service.releaseTurn('u1', 'turn-1');
  assert.equal(reservations.size, 0);
});
