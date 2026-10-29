'use client';

import { useEffect, useMemo, useState } from 'react';
import type { ModelProviderConfig } from '@oteam/shared';
import { Check, ChevronLeft, ChevronRight, Cog, Database, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { useI18n } from '@/i18n';
import {
  CUSTOM_PROVIDER,
  MODEL_PROVIDERS,
  findProviderSite,
  providerLogo,
  type ModelProvider,
  type ModelProviderSite,
} from '@/lib/model-presets';
import { cn } from '@/lib/utils';

/** Database-with-gear mark used for the Models settings tab. */
export function ModelsIcon({ className }: { className?: string }) {
  return (
    <span className={cn('relative inline-flex items-center justify-center', className)}>
      <Database className="size-4" strokeWidth={1.75} />
      <Cog className="absolute -bottom-1 -right-1 size-2.5" strokeWidth={2} />
    </span>
  );
}

/** Compact field styling for the provider editor (12px, #61666B). */
const FIELD_LABEL =
  'text-xs font-normal leading-none text-[#61666B] dark:text-muted-foreground';
const FIELD_INPUT =
  'h-9 rounded-lg border-input [border-width:0.5px] text-xs text-[#61666B] shadow-none placeholder:text-muted-foreground/70 focus-visible:border-foreground/30 focus-visible:ring-0 dark:text-foreground';

interface EditorState {
  mode: 'add' | 'edit';
  key: string;
  custom: boolean;
  title: string;
  siteLabel: string | null;
  flag: string | null;
  logo: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  enabled: boolean;
}

function siteEditor(
  provider: ModelProvider,
  site: ModelProviderSite,
): EditorState {
  const title =
    provider.sites.length > 1 ? `${provider.name} · ${site.label}` : provider.name;
  return {
    mode: 'add',
    key: site.id,
    custom: false,
    title,
    siteLabel: provider.sites.length > 1 ? site.label : null,
    flag: provider.sites.length > 1 ? (site.flag ?? null) : null,
    logo: provider.logo,
    name: title,
    baseUrl: site.baseUrl,
    apiKey: '',
    model: site.model,
    enabled: false,
  };
}

function customEditor(): EditorState {
  return {
    mode: 'add',
    key: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    custom: true,
    title: CUSTOM_PROVIDER.name,
    siteLabel: null,
    flag: null,
    logo: CUSTOM_PROVIDER.logo,
    name: '',
    baseUrl: '',
    apiKey: '',
    model: '',
    enabled: false,
  };
}

function rowEditor(row: ModelProviderConfig): EditorState {
  const site = findProviderSite(row.key);
  return {
    mode: 'edit',
    key: row.key,
    custom: row.custom,
    title: row.name || site?.provider.name || row.key,
    siteLabel: site?.site.label ?? null,
    flag: site?.site.flag ?? null,
    logo: providerLogo(row.key, row.custom),
    name: row.name,
    baseUrl: row.baseUrl,
    apiKey: row.apiKey,
    model: row.model,
    enabled: row.enabled,
  };
}

function ProviderEditor({
  editor,
  onCancel,
  onSaved,
}: {
  editor: EditorState;
  onCancel: () => void;
  onSaved: (row: ModelProviderConfig) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(editor.name);
  const [baseUrl, setBaseUrl] = useState(editor.baseUrl);
  const [apiKey, setApiKey] = useState(editor.apiKey);
  const [model, setModel] = useState(editor.model);
  const [enabled, setEnabled] = useState(editor.enabled);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(): Promise<void> {
    const trimmedName = name.trim();
    if (editor.custom && trimmedName === '') {
      setError(t('settings.models.nameRequired'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      const row = await api.updateModelProvider(editor.key, {
        name: trimmedName === '' ? editor.title : trimmedName,
        custom: editor.custom,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        model: model.trim(),
        enabled,
      });
      onSaved(row);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.updateFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-2xl border bg-background">
      <div className="flex items-center gap-3 border-b px-4 py-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- local brand logo */}
        <img src={editor.logo} alt="" className="size-5 shrink-0 rounded object-contain" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">
            {editor.custom ? t('settings.models.custom') : editor.title}
          </p>
          {editor.siteLabel !== null ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {editor.flag !== null ? (
                // eslint-disable-next-line @next/next/no-img-element -- static flag asset
                <img
                  src={editor.flag}
                  alt=""
                  className="h-3 w-4 shrink-0 rounded-[1px] object-cover"
                />
              ) : null}
              <span className="truncate">
                {editor.siteLabel} · {baseUrl}
              </span>
            </p>
          ) : null}
        </div>
        {editor.custom ? (
          <span className="shrink-0 rounded-md border px-2 py-0.5 text-xs text-muted-foreground">
            {t('settings.models.custom')}
          </span>
        ) : null}
      </div>
      <div className="space-y-3 p-4">
        {editor.custom ? (
          <div className="space-y-1.5">
            <Label htmlFor="model-provider-name" className={FIELD_LABEL}>
              {t('settings.models.name')}
            </Label>
            <Input
              id="model-provider-name"
              className={FIELD_INPUT}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="mygpt"
            />
          </div>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="model-provider-base-url" className={FIELD_LABEL}>
            {t('settings.models.baseUrl')}
          </Label>
          <Input
            id="model-provider-base-url"
              className={FIELD_INPUT}
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder="https://api.example.com/v1"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="model-provider-api-key" className={FIELD_LABEL}>
            {t('settings.models.apiKey')}
          </Label>
          <Input
            id="model-provider-api-key"
              className={FIELD_INPUT}
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder="sk-..."
            autoComplete="off"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="model-provider-model" className={FIELD_LABEL}>
            {t('settings.models.model')}
          </Label>
          <Input
            id="model-provider-model"
              className={FIELD_INPUT}
            value={model}
            onChange={(event) => setModel(event.target.value)}
            placeholder="model-id"
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
            className="size-4 cursor-pointer accent-foreground"
          />
          {t('settings.models.enable')}
        </label>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        <div className="flex items-center justify-end gap-3 pt-1">
          <Button
            type="button"
            variant="outline"
            className="h-10 rounded-xl px-5 text-sm font-normal"
            onClick={onCancel}
          >
            {t('settings.cancel')}
          </Button>
          <Button
            type="button"
            className="h-10 rounded-xl px-5 text-sm font-normal"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving ? t('settings.saving') : t('settings.save')}
          </Button>
        </div>
      </div>
    </section>
  );
}

function ProviderRow({
  row,
  onEdit,
  onDelete,
}: {
  row: ModelProviderConfig;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-3 rounded-2xl border bg-background px-5 py-4">
      {/* eslint-disable-next-line @next/next/no-img-element -- local brand logo */}
      <img
        src={providerLogo(row.key, row.custom)}
        alt=""
        className="size-5 shrink-0 rounded object-contain"
      />
      <span className="min-w-0 truncate text-sm">{row.name || row.key}</span>
      {row.custom ? (
        <span className="shrink-0 rounded-md border px-2 py-0.5 text-xs text-muted-foreground">
          {t('settings.models.custom')}
        </span>
      ) : null}
      <span
        className={cn(
          'size-2 shrink-0 rounded-full',
          row.enabled ? 'bg-green-500' : 'bg-muted-foreground/40',
        )}
        title={
          row.enabled
            ? t('settings.models.statusEnabled')
            : t('settings.models.statusDisabled')
        }
      />
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onEdit}>
          {t('settings.models.edit')}
        </Button>
        <button
          type="button"
          onClick={onDelete}
          className="cursor-pointer px-2 text-sm text-destructive hover:underline"
        >
          {t('settings.models.delete')}
        </button>
      </div>
    </div>
  );
}

export function ModelsSection() {
  const { t } = useI18n();
  const [rows, setRows] = useState<ModelProviderConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const [sitePicker, setSitePicker] = useState<ModelProvider | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .modelProviders()
      .then((list) => {
        if (!cancelled) setRows(list);
      })
      .catch(() => {
        if (!cancelled) setError(t('settings.models.loadFailed'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  const addedKeys = useMemo(() => new Set(rows.map((row) => row.key)), [rows]);
  const sortedRows = useMemo(
    () =>
      [...rows].sort((a, b) => {
        if (a.custom !== b.custom) return a.custom ? 1 : -1;
        return (a.name || a.key).localeCompare(b.name || b.key, 'en');
      }),
    [rows],
  );

  function handleSaved(row: ModelProviderConfig): void {
    setRows((prev) => {
      const index = prev.findIndex((item) => item.key === row.key);
      if (index === -1) return [...prev, row];
      const next = [...prev];
      next[index] = row;
      return next;
    });
    setEditor(null);
  }

  async function handleDelete(row: ModelProviderConfig): Promise<void> {
    setError('');
    try {
      await api.deleteModelProvider(row.key);
      setRows((prev) => prev.filter((item) => item.key !== row.key));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.updateFailed'));
    }
  }

  function chooseProvider(provider: ModelProvider): void {
    if (provider.sites.length > 1) {
      setSitePicker(provider);
      return;
    }
    const site = provider.sites[0];
    if (site === undefined) return;
    setEditor(siteEditor(provider, site));
    setPicking(false);
    setSitePicker(null);
  }

  function chooseSite(provider: ModelProvider, site: ModelProviderSite): void {
    if (addedKeys.has(site.id)) return;
    setEditor(siteEditor(provider, site));
    setPicking(false);
    setSitePicker(null);
  }

  if (loading) {
    return <p className="text-sm text-muted-foreground">{t('chat.loading')}</p>;
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h3 className="text-base font-normal">{t('settings.models')}</h3>
        <p className="text-sm text-muted-foreground">
          {t('settings.models.hint')}
        </p>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      {sortedRows.length > 0 ? (
        <div className="space-y-3">
          {sortedRows.map((row) => (
            <ProviderRow
              key={row.key}
              row={row}
              onEdit={() => setEditor(rowEditor(row))}
              onDelete={() => void handleDelete(row)}
            />
          ))}
        </div>
      ) : null}

      {editor !== null ? (
        <ProviderEditor
          editor={editor}
          onCancel={() => setEditor(null)}
          onSaved={handleSaved}
        />
      ) : null}

      {editor === null && picking ? (
        <div className="rounded-2xl border bg-background">
          {sitePicker !== null ? (
            <>
              <div className="flex items-center gap-2 border-b px-3 py-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('settings.models.back')}
                  onClick={() => setSitePicker(null)}
                >
                  <ChevronLeft className="size-4" />
                </Button>
                <div className="flex min-w-0 items-center gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element -- local brand logo */}
                  <img
                    src={sitePicker.logo}
                    alt=""
                    className="size-5 shrink-0 rounded object-contain"
                  />
                  <span className="truncate text-sm">{sitePicker.name}</span>
                </div>
              </div>
              <div className="max-h-[320px] overflow-y-auto p-2">
                {sitePicker.sites.map((site) => {
                  const added = addedKeys.has(site.id);
                  return (
                    <button
                      key={site.id}
                      type="button"
                      disabled={added}
                      onClick={() => chooseSite(sitePicker, site)}
                      className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-[var(--oteam-nav-hover)] disabled:cursor-default disabled:opacity-40"
                    >
                      <span className="flex w-24 shrink-0 items-center gap-2">
                        {site.flag ? (
                          // eslint-disable-next-line @next/next/no-img-element -- static flag asset
                          <img
                            src={site.flag}
                            alt=""
                            className="h-3.5 w-5 shrink-0 rounded-[2px] object-cover"
                          />
                        ) : (
                          <span className="h-3.5 w-5 shrink-0" />
                        )}
                        <span>{site.label}</span>
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                        {site.baseUrl}
                      </span>
                      {added ? <Check className="size-4 shrink-0" /> : null}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="max-h-[320px] overflow-y-auto p-2">
              {MODEL_PROVIDERS.map((provider) => {
                const allAdded = provider.sites.every((site) =>
                  addedKeys.has(site.id),
                );
                return (
                  <button
                    key={provider.id}
                    type="button"
                    disabled={allAdded}
                    onClick={() => chooseProvider(provider)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-[var(--oteam-nav-hover)] disabled:cursor-default disabled:opacity-40"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- local brand logo */}
                    <img
                      src={provider.logo}
                      alt=""
                      className="size-5 shrink-0 rounded object-contain"
                    />
                    <span className="min-w-0 flex-1 truncate">{provider.name}</span>
                    {allAdded ? (
                      <Check className="size-4 shrink-0" />
                    ) : provider.sites.length > 1 ? (
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    ) : null}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setEditor(customEditor());
                  setPicking(false);
                }}
                className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-[var(--oteam-nav-hover)]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- local brand logo */}
                <img
                  src={CUSTOM_PROVIDER.logo}
                  alt=""
                  className="size-5 shrink-0 rounded object-contain"
                />
                <span className="min-w-0 flex-1 truncate">
                  {t('settings.models.custom')}
                </span>
              </button>
            </div>
          )}
        </div>
      ) : null}

      {editor === null ? (
        <button
          type="button"
          onClick={() => {
            setPicking((value) => !value);
            setSitePicker(null);
          }}
          className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed px-4 py-4 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Plus className="size-4" />
          {t('settings.models.add')}
        </button>
      ) : null}
    </div>
  );
}
