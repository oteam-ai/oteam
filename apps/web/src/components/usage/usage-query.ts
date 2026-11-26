import { useEffect, useMemo, useState } from 'react';
import type {
  UsageGroupBy,
  UsageOptionsResponse,
  UsageQuery,
  UsageRangePreset,
  UsageResponse,
} from '@oteam/shared';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';

export interface UsageFilters {
  range: UsageRangePreset;
  from: string;
  to: string;
  userId: string;
  providerKey: string;
  modelId: string;
  groupBy: UsageGroupBy;
}

export function todayKey(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function useUsageDashboard(isAdmin: boolean) {
  const { t } = useI18n();
  const [filters, setFilters] = useState<UsageFilters>({
    range: 'last7',
    from: todayKey(),
    to: todayKey(),
    userId: '',
    providerKey: '',
    modelId: '',
    groupBy: 'none',
  });
  const [data, setData] = useState<UsageResponse | null>(null);
  const [options, setOptions] = useState<UsageOptionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [optionsError, setOptionsError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.usageOptions(controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setOptions(next);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setOptionsError(err instanceof Error ? err.message : t('usage.optionsFailed'));
        }
      });
    return () => controller.abort();
  }, [t]);

  const query = useMemo<UsageQuery>(() => ({
    range: filters.range,
    ...(filters.range === 'custom' ? { from: filters.from, to: filters.to } : {}),
    ...(isAdmin && filters.userId !== '' ? { userId: filters.userId } : {}),
    ...(filters.providerKey !== '' ? { providerKey: filters.providerKey } : {}),
    ...(filters.modelId !== '' ? { modelId: filters.modelId } : {}),
    groupBy: filters.groupBy,
  }), [filters, isAdmin]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.usage(query, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setData(next);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : t('usage.loadFailed'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, reloadKey, t]);

  function update<K extends keyof UsageFilters>(key: K, value: UsageFilters[K]): void {
    setFilters((current) => {
      const next = { ...current, [key]: value };
      if (key === 'providerKey') next.modelId = '';
      return next;
    });
  }

  return {
    filters,
    update,
    data,
    options,
    loading,
    error,
    optionsError,
    reload: () => setReloadKey((value) => value + 1),
  };
}
