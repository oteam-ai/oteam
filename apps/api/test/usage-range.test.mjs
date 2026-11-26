import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  resolveUsageRange,
  usageDateKey,
  usageHourKey,
  usageMonthBounds,
} from '../src/usage/usage-range.ts';

const NOW = new Date('2026-03-01T00:30:00.000Z');

test('today uses the Asia/Shanghai day and UTC half-open bounds', () => {
  const range = resolveUsageRange('today', undefined, undefined, NOW);
  assert.equal(range.from.toISOString(), '2026-02-28T16:00:00.000Z');
  assert.equal(range.to.toISOString(), '2026-03-01T16:00:00.000Z');
  assert.deepEqual(range.dates, ['2026-03-01']);
});

test('yesterday and last seven days include the expected natural days', () => {
  const yesterday = resolveUsageRange('yesterday', undefined, undefined, NOW);
  assert.deepEqual(yesterday.dates, ['2026-02-28']);
  assert.equal(yesterday.from.toISOString(), '2026-02-27T16:00:00.000Z');

  const week = resolveUsageRange('last7', undefined, undefined, NOW);
  assert.equal(week.dates.length, 7);
  assert.equal(week.dates[0], '2026-02-23');
  assert.equal(week.dates.at(-1), '2026-03-01');
});

test('this month and last month cross the year boundary correctly', () => {
  const january = new Date('2026-01-15T04:00:00.000Z');
  const current = resolveUsageRange('thisMonth', undefined, undefined, january);
  assert.equal(current.from.toISOString(), '2025-12-31T16:00:00.000Z');
  assert.equal(current.to.toISOString(), '2026-01-31T16:00:00.000Z');

  const previous = resolveUsageRange('lastMonth', undefined, undefined, january);
  assert.equal(previous.from.toISOString(), '2025-11-30T16:00:00.000Z');
  assert.equal(previous.to.toISOString(), '2025-12-31T16:00:00.000Z');
  assert.equal(previous.dates.length, 31);
});

test('custom ranges include both endpoints and reject invalid or oversized input', () => {
  const range = resolveUsageRange('custom', '2026-02-27', '2026-03-02', NOW);
  assert.deepEqual(range.dates, ['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
  assert.equal(range.from.toISOString(), '2026-02-26T16:00:00.000Z');
  assert.equal(range.to.toISOString(), '2026-03-02T16:00:00.000Z');
  assert.throws(() => resolveUsageRange('custom', '2026-03-02', '2026-02-27', NOW));
  assert.throws(() => resolveUsageRange('custom', '2026-02-30', '2026-03-02', NOW));
  assert.throws(() => resolveUsageRange('custom', '2024-01-01', '2026-03-02', NOW));
});

test('monthly quota bounds and date keys share the same timezone', () => {
  const bounds = usageMonthBounds(NOW);
  assert.equal(bounds.periodStart.toISOString(), '2026-02-28T16:00:00.000Z');
  assert.equal(bounds.periodEnd.toISOString(), '2026-03-31T16:00:00.000Z');
  assert.equal(usageDateKey(new Date('2026-02-28T15:59:59.999Z')), '2026-02-28');
  assert.equal(usageDateKey(new Date('2026-02-28T16:00:00.000Z')), '2026-03-01');
  assert.equal(usageHourKey(new Date('2026-02-28T15:59:59.999Z')), '2026-02-28T23:00');
  assert.equal(usageHourKey(new Date('2026-02-28T16:00:00.000Z')), '2026-03-01T00:00');
});
