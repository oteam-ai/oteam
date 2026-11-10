import type { MarketSource, SkillSource } from '@oteam/shared';
import type { MessageKey } from '@/i18n/messages';

export type Translate = (
  key: MessageKey,
  vars?: Record<string, string | number>,
) => string;

/** Localized label for wherever an installed/market skill came from. */
export function skillSourceLabel(
  t: Translate,
  source: SkillSource | MarketSource,
): string {
  switch (source) {
    case 'skillhub':
      return t('skills.source.skillhub');
    case 'skills-sh':
      return t('skills.source.skillsSh');
    case 'catalog':
      return t('skills.source.catalog');
    case 'custom':
      return t('skills.source.custom');
    default:
      return t('skills.source.custom');
  }
}

/** Total number of market entries: >1000 shown as K with one decimal. */
export function formatTotalCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  if (value > 1000) return `${(value / 1000).toFixed(1)}K`;
  return String(Math.round(value));
}

/** Locale-aware compact metric: zh uses 万/亿, en uses K/M/B. */
export function formatMetricCount(
  value: number | null,
  locale: 'zh' | 'en',
): string | null {
  if (value === null || !Number.isFinite(value) || value < 0) return null;
  if (locale === 'zh') {
    if (value >= 100_000_000) return `${trim(value / 100_000_000)}亿`;
    if (value >= 10_000) return `${trim(value / 10_000)}万`;
    return String(Math.round(value));
  }
  if (value >= 1_000_000_000) return `${trim(value / 1_000_000_000)}B`;
  return formatInstallCount(value);
}

/** Compact remote install counter: 1200 → 1.2K, 3400000 → 3.4M. */
export function formatInstallCount(value: number | null): string | null {
  if (value === null || !Number.isFinite(value) || value < 0) return null;
  if (value >= 1_000_000) return `${trim(value / 1_000_000)}M`;
  if (value >= 1_000) return `${trim(value / 1_000)}K`;
  return String(Math.round(value));
}

function trim(value: number): string {
  return value.toFixed(1).replace(/\.0$/, '');
}

export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message !== '' ? err.message : fallback;
}
