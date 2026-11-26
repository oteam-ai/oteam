'use client';

import { useEffect, useState } from 'react';
import type { UsageQuotaEntry } from '@oteam/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';

function number(value: number): string {
  return value.toLocaleString();
}

export function QuotaEditor({ onChanged }: { onChanged: () => void }) {
  const { t } = useI18n();
  const [entries, setEntries] = useState<UsageQuotaEntry[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savedId, setSavedId] = useState('');
  const [pendingId, setPendingId] = useState('');

  useEffect(() => {
    let cancelled = false;
    api.usageQuotas()
      .then((next) => {
        if (cancelled) return;
        setEntries(next);
        setDrafts(Object.fromEntries(next.map((entry) => [
          entry.user.id,
          entry.maxTokens === null ? '' : String(entry.maxTokens),
        ])));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : t('usage.quotaLoadFailed'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  async function save(entry: UsageQuotaEntry, unlimited = false): Promise<void> {
    const raw = drafts[entry.user.id] ?? '';
    const maxTokens = unlimited ? null : raw.trim() === '' ? null : Number(raw);
    if (maxTokens !== null && (!Number.isSafeInteger(maxTokens) || maxTokens < 0 || maxTokens > 2_147_483_647)) {
      setError(t('usage.quotaFailed'));
      return;
    }
    setPendingId(entry.user.id);
    setError('');
    try {
      const updated = await api.updateUsageQuota(entry.user.id, maxTokens);
      setEntries((current) => current.map((item) => item.user.id === updated.user.id ? updated : item));
      setDrafts((current) => ({ ...current, [updated.user.id]: updated.maxTokens === null ? '' : String(updated.maxTokens) }));
      setSavedId(updated.user.id);
      window.setTimeout(() => setSavedId(''), 1600);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('usage.quotaFailed'));
    } finally {
      setPendingId('');
    }
  }

  return (
    <section className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-base font-normal">{t('usage.quotaTitle')}</h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{t('usage.quotaHint')}</p>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {loading ? (
        <p className="text-sm text-muted-foreground">{t('usage.quotasLoading')}</p>
      ) : (
        <div className="divide-y border-y">
          {entries.map((entry) => (
            <div key={entry.user.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{entry.user.name || entry.user.email}</p>
                <p className="truncate text-xs text-muted-foreground">{entry.user.email}</p>
              </div>
              <div className="w-full text-xs text-muted-foreground sm:w-auto sm:min-w-28">
                {entry.maxTokens === null
                  ? t('usage.quotaUnlimited')
                  : t('usage.quotaUsed', { used: number(entry.usedTokens), max: number(entry.maxTokens) })}
              </div>
              <Input
                aria-label={`${t('usage.quotaPlaceholder')} ${entry.user.name || entry.user.email}`}
                inputMode="numeric"
                value={drafts[entry.user.id] ?? ''}
                onChange={(event) => setDrafts((current) => ({ ...current, [entry.user.id]: event.target.value }))}
                placeholder={t('usage.quotaPlaceholder')}
                className="h-8 w-full rounded-lg border-border/60 shadow-none sm:w-40"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pendingId === entry.user.id}
                onClick={() => void save(entry)}
              >
                {savedId === entry.user.id ? t('settings.saved') : t('usage.quotaSave')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={pendingId === entry.user.id || entry.maxTokens === null}
                onClick={() => void save(entry, true)}
              >
                {t('usage.quotaClear')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
