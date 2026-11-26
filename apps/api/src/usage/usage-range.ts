export type UsageRangePreset =
  | 'today'
  | 'yesterday'
  | 'last7'
  | 'last30'
  | 'thisMonth'
  | 'lastMonth'
  | 'custom';

export interface UsageRange {
  preset: UsageRangePreset;
  from: Date;
  to: Date;
  dates: string[];
  timezone: string;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_TIMEZONE = 'Asia/Shanghai';

function dateKey(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

function offsetAt(utc: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(utc);
  const value = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? '0');
  const wallTime = Date.UTC(
    value('year'), value('month') - 1, value('day'),
    value('hour'), value('minute'), value('second'),
  );
  return wallTime - utc.getTime();
}

function zonedTimeToUtc(local: Date, timeZone: string): Date {
  const guess = local.getTime() - offsetAt(local, timeZone);
  const corrected = new Date(guess);
  const secondOffset = offsetAt(corrected, timeZone);
  if (secondOffset !== offsetAt(local, timeZone)) {
    return new Date(guess - (secondOffset - offsetAt(local, timeZone)));
  }
  return corrected;
}

function utcDate(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date));
}

function addDays(day: string, amount: number): string {
  const date = utcDate(day);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function startOfMonth(day: string, offset = 0): string {
  const date = utcDate(day);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 10);
}

function normalizeDateInput(value: string | undefined): string | null {
  if (value === undefined || !DATE_PATTERN.test(value)) return null;
  const date = utcDate(value);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value
    ? null
    : value;
}

export function isUsageRangePreset(value: string | undefined): value is UsageRangePreset {
  return value === 'today' || value === 'yesterday' || value === 'last7' ||
    value === 'last30' || value === 'thisMonth' || value === 'lastMonth' ||
    value === 'custom';
}

function enumerateDates(from: string, to: string): string[] {
  const dates: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) dates.push(day);
  return dates;
}

export function resolveUsageRange(
  preset: UsageRangePreset = 'last7',
  from?: string,
  to?: string,
  now = new Date(),
  timezone = DEFAULT_TIMEZONE,
): UsageRange {
  const today = dateKey(now, timezone);
  let start = today;
  let end = today;
  if (preset === 'yesterday') {
    start = addDays(today, -1);
    end = start;
  } else if (preset === 'last7') {
    start = addDays(today, -6);
  } else if (preset === 'last30') {
    start = addDays(today, -29);
  } else if (preset === 'thisMonth') {
    start = startOfMonth(today);
    end = addDays(startOfMonth(today, 1), -1);
  } else if (preset === 'lastMonth') {
    start = startOfMonth(today, -1);
    end = addDays(startOfMonth(today), -1);
  } else if (preset === 'custom') {
    const customFrom = normalizeDateInput(from);
    const customTo = normalizeDateInput(to);
    if (customFrom === null || customTo === null || customFrom > customTo) {
      throw new Error('invalid custom usage range');
    }
    if (enumerateDates(customFrom, customTo).length > 366) {
      throw new Error('custom usage range is too large');
    }
    start = customFrom;
    end = customTo;
  }
  return {
    preset,
    from: zonedTimeToUtc(utcDate(start), timezone),
    to: zonedTimeToUtc(utcDate(addDays(end, 1)), timezone),
    dates: enumerateDates(start, end),
    timezone,
  };
}

export function usageMonthBounds(now = new Date(), timezone = DEFAULT_TIMEZONE): {
  periodStart: Date;
  periodEnd: Date;
} {
  const range = resolveUsageRange('thisMonth', undefined, undefined, now, timezone);
  return { periodStart: range.from, periodEnd: range.to };
}

export function usageDateKey(date: Date, timezone = DEFAULT_TIMEZONE): string {
  return dateKey(date, timezone);
}

export function usageHourKey(date: Date, timezone = DEFAULT_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const hour = parts.find((part) => part.type === 'hour')?.value ?? '00';
  return `${dateKey(date, timezone)}T${hour}:00`;
}
