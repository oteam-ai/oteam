'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { USAGE_UNKNOWN_MODEL, USAGE_UNKNOWN_PROVIDER, type User } from '@oteam/shared';
import { Check, ChevronDown, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { QuotaEditor } from './quota-editor';
import { useUsageDashboard } from './usage-query';
import { UsageBarChart } from './usage-bar-chart';

function number(value: number): string {
  return value.toLocaleString();
}

interface SelectOption {
  value: string;
  label: string;
}

interface MenuPosition {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
}

function SelectField({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerId = useId();
  const selected = options.find((option) => option.value === value) ?? options[0];

  const getMenuPosition = useCallback((): MenuPosition | null => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect === undefined) return null;
    const width = Math.min(Math.max(rect.width, 180), window.innerWidth - 16);
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openAbove = spaceBelow < 220 && spaceAbove > spaceBelow;
    return {
      left,
      ...(openAbove ? { bottom: window.innerHeight - rect.top + 8 } : { top: rect.bottom + 8 }),
      width,
      maxHeight: Math.max(96, Math.min(288, openAbove ? spaceAbove : spaceBelow)),
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const reposition = (): void => setPosition(getMenuPosition());
    const onScroll = (event: Event): void => {
      if (menuRef.current?.contains(event.target as Node)) return;
      reposition();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, getMenuPosition]);

  return (
    <div ref={rootRef} className={cn('relative space-y-1.5', className)}>
      <Label htmlFor={triggerId} className="text-xs font-normal text-muted-foreground">{label}</Label>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            setOpen(false);
            return;
          }
          setPosition(getMenuPosition());
          setOpen(true);
        }}
        className="flex h-10 w-full cursor-pointer items-center gap-2 rounded-xl border border-input bg-background px-3 text-sm font-normal text-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:ring-1 focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1 truncate text-left">{selected?.label ?? ''}</span>
        <ChevronDown className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && position !== null
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={label}
              style={{
                left: position.left,
                top: position.top,
                bottom: position.bottom,
                width: position.width,
                maxHeight: position.maxHeight,
              }}
              className="fixed z-[60] overflow-y-auto rounded-2xl bg-[rgba(248,249,250,0.72)] p-1 shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)] backdrop-blur-[40px] backdrop-saturate-150 dark:bg-[rgba(67,69,74,0.72)] dark:shadow-[0_0_0_0.5px_rgba(255,255,255,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)]"
            >
              {options.map((option) => {
                const isSelected = option.value === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isSelected}
                    onClick={() => {
                      onChange(option.value);
                      setOpen(false);
                      triggerRef.current?.focus();
                    }}
                    className={cn(
                      'flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-1.5 text-left text-sm font-normal text-foreground transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:hover:bg-white/[0.08]',
                      isSelected && 'bg-muted/70',
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    {isSelected ? <Check className="size-3.5 shrink-0" /> : null}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

export function UsageEmbedded({ user, onExit }: { user: User | null; onExit: () => void }) {
  const { t } = useI18n();
  const isAdmin = user?.isAdmin === true;
  const dashboard = useUsageDashboard(isAdmin);
  const { filters, update, data, options } = dashboard;
  const selectedProvider = filters.providerKey === ''
    ? undefined
    : options?.providers.find((provider) => (provider.key ?? USAGE_UNKNOWN_PROVIDER) === filters.providerKey);

  useEffect(() => {
    document.title = `${t('usage.title')} - oteam`;
  }, [t]);

  const summary = data === null ? [] : [
    [t('usage.total'), data.totals.totalTokens],
    [t('usage.input'), data.totals.inputTokens],
    [t('usage.output'), data.totals.outputTokens],
    [t('usage.cacheRead'), data.totals.cacheReadTokens],
    [t('usage.billable'), data.totals.billableTokens],
  ] as const;
  const rangeOptions = (['today', 'yesterday', 'last7', 'last30', 'thisMonth', 'lastMonth', 'custom'] as const)
    .map((range) => ({ value: range, label: t(`usage.range.${range}`) }));
  const userOptions = [
    { value: '', label: t('usage.allUsers') },
    ...(options?.users?.map((item) => ({ value: item.id, label: item.name || item.email })) ?? []),
  ];
  const providerOptions = [
    { value: '', label: t('usage.allProviders') },
    ...(options?.providers.map((provider) => ({
      value: provider.key ?? USAGE_UNKNOWN_PROVIDER,
      label: provider.key === null ? t('usage.unknownProvider') : provider.name,
    })) ?? []),
  ];
  const models = (selectedProvider?.models ?? options?.providers.flatMap((provider) => provider.models) ?? [])
    .filter((model, index, all) => all.findIndex((item) => item.id === model.id) === index);
  const modelOptions = [
    { value: '', label: t('usage.allModels') },
    { value: USAGE_UNKNOWN_MODEL, label: t('usage.unknownModel') },
    ...models.map((model) => ({
      value: model.id,
      label: selectedProvider === undefined && filters.providerKey === ''
        ? `${model.name} · ${options?.providers.find((provider) => provider.key === model.providerKey)?.name ?? t('usage.unknownProvider')}`
        : model.name,
    })),
  ];
  const groupOptions = [
    { value: 'none', label: t('usage.group.none') },
    ...(isAdmin ? [{ value: 'user', label: t('usage.group.user') }] : []),
    { value: 'provider', label: t('usage.group.provider') },
    { value: 'model', label: t('usage.group.model') },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-8 sm:py-8">
      <header className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-lg font-medium">{isAdmin ? t('usage.title') : t('usage.myUsage')}</h1>
          <p className="text-sm text-muted-foreground">{t('usage.subtitle')}</p>
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={onExit} aria-label={t('usage.backToChat')}>
          <X className="size-4" />
        </Button>
      </header>

      <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {summary.map(([label, value]) => (
          <div key={label} className="rounded-xl border px-4 py-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-1 text-lg font-normal tabular-nums">{number(value)}</p>
          </div>
        ))}
      </section>

      {data?.quota ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-4 py-3 text-sm">
          <span className="text-muted-foreground">{t('usage.monthlyQuota')}</span>
          <span className="tabular-nums">
            {data.quota.maxTokens === null
              ? t('usage.quotaUnlimited')
              : t('usage.quotaUsed', { used: number(data.quota.usedTokens), max: number(data.quota.maxTokens) })}
          </span>
          {data.quota.remainingTokens !== null ? (
            <span className="text-xs text-muted-foreground">
              {t('usage.quotaRemaining', { remaining: number(data.quota.remainingTokens) })}
            </span>
          ) : null}
          {data.quota.maxTokens !== null ? (
            <span className="ml-auto h-1.5 w-32 overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full bg-foreground/70"
                style={{ width: `${Math.min(100, data.quota.maxTokens === 0 ? 100 : data.quota.usedTokens / data.quota.maxTokens * 100)}%` }}
              />
            </span>
          ) : null}
        </div>
      ) : null}

      <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <SelectField
          label={t('usage.range')}
          value={filters.range}
          onChange={(value) => update('range', value as typeof filters.range)}
          options={rangeOptions}
        />
        {isAdmin ? (
          <SelectField
            label={t('usage.user')}
            value={filters.userId}
            onChange={(value) => update('userId', value)}
            options={userOptions}
          />
        ) : null}
        <SelectField
          label={t('usage.provider')}
          value={filters.providerKey}
          onChange={(value) => update('providerKey', value)}
          options={providerOptions}
        />
        <SelectField
          label={t('usage.model')}
          value={filters.modelId}
          onChange={(value) => update('modelId', value)}
          options={modelOptions}
        />
        <SelectField
          label={t('usage.groupBy')}
          value={filters.groupBy}
          onChange={(value) => update('groupBy', value as typeof filters.groupBy)}
          options={groupOptions}
        />
      </section>

      {filters.range === 'custom' ? (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="space-y-1.5">
            <Label className="text-xs font-normal text-muted-foreground">{t('usage.from')}</Label>
            <Input type="date" value={filters.from} onChange={(event) => update('from', event.target.value)} className="h-9 w-44" />
          </label>
          <label className="space-y-1.5">
            <Label className="text-xs font-normal text-muted-foreground">{t('usage.to')}</Label>
            <Input type="date" value={filters.to} onChange={(event) => update('to', event.target.value)} className="h-9 w-44" />
          </label>
        </div>
      ) : null}

      {dashboard.error ? <p className="mt-4 text-sm text-destructive">{dashboard.error}</p> : null}
      {dashboard.optionsError ? <p className="mt-4 text-sm text-destructive">{dashboard.optionsError}</p> : null}
      {dashboard.loading && data === null ? <p className="mt-6 text-sm text-muted-foreground">{t('chat.loading')}</p> : null}

      <section className="mt-6 rounded-2xl border p-4 sm:p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-sm font-normal">
            {data !== null && data.hourly.length > 0 ? t('usage.hourlyChart') : t('usage.dailyChart')}
          </h2>
          {dashboard.loading ? <span className="text-xs text-muted-foreground">{t('chat.loading')}</span> : null}
        </div>
        {data !== null && data.totals.totalTokens === 0 ? (
          <p className="py-12 text-center text-sm text-muted-foreground">{t('usage.empty')}</p>
        ) : data !== null ? (
          <UsageBarChart
            points={data.hourly.length > 0 ? data.hourly : data.daily}
            groups={data.groups}
            grouped={filters.groupBy !== 'none'}
            hourly={data.hourly.length > 0}
            preset={data.range.preset}
          />
        ) : null}
        <p className="mt-3 text-xs text-muted-foreground">{t('usage.backfillHint')}</p>
      </section>

      {isAdmin ? (
        <section className="mt-10">
          <QuotaEditor onChanged={dashboard.reload} />
        </section>
      ) : null}
    </div>
  );
}
