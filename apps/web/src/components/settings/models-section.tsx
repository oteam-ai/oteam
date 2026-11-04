'use client';

import {
  useEffect,
  useMemo,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { ModelDefinition, ModelProviderConfig } from '@oteam/shared';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cog,
  Database,
  Eye,
  EyeOff,
  Grip,
  HelpCircle,
  Plus,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { OteamMark } from '@/components/brand/oteam-mark';
import { api } from '@/lib/api';
import { notifyModelsUpdated } from '@/lib/model-events';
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
  'h-9 rounded-lg border-input [border-width:0.5px] text-xs text-foreground shadow-none placeholder:text-muted-foreground/70 focus-visible:border-foreground/30 focus-visible:ring-0';

type ModelRow = ModelDefinition & { uid: string };

function makeUid(): string {
  return Math.random().toString(36).slice(2, 10);
}

function emptyModel(partial?: Partial<ModelDefinition>): ModelRow {
  return {
    uid: makeUid(),
    id: '',
    name: '',
    contextWindow: '',
    maxOutputTokens: '',
    inputText: true,
    inputImage: false,
    reasoning: false,
    ...partial,
  };
}

function toRows(models: ModelDefinition[]): ModelRow[] {
  return models.map((model) => ({
    id: model.id,
    name: model.name,
    contextWindow: model.contextWindow,
    maxOutputTokens: model.maxOutputTokens,
    inputText: model.inputText,
    inputImage: model.inputImage,
    reasoning: model.reasoning,
    uid: makeUid(),
  }));
}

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
  protocol: string;
  apiKey: string;
  model: string;
  models: ModelDefinition[];
  verified: boolean;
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
    protocol: site.protocol,
    baseUrl: site.baseUrl,
    apiKey: '',
    model: site.model,
    models: [],
    verified: false,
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
    protocol: 'openai-chat',
    baseUrl: '',
    apiKey: '',
    model: '',
    models: [],
    verified: false,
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
    protocol: row.protocol,
    baseUrl: row.baseUrl,
    apiKey: row.apiKey,
    model: row.model,
    models: row.models ?? [],
    verified: row.verified,
    enabled: row.enabled,
  };
}

function ModelPickerDialog({
  open,
  onOpenChange,
  baseUrl,
  apiKey,
  selected,
  onApply,
  onFetched,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  baseUrl: string;
  apiKey: string;
  selected: string[];
  onApply: (models: string[]) => void;
  onFetched?: () => void;
}) {
  const { t } = useI18n();
  const [available, setAvailable] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [checked, setChecked] = useState<string[]>(selected);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setChecked(selected);
    setQuery('');
    setError('');
    setAvailable([]);
    setLoading(true);
    api
      .fetchProviderModels(baseUrl.trim(), apiKey.trim())
      .then((result) => {
        if (cancelled) return;
        setAvailable(result.models);
        setChecked((prev) => prev.filter((id) => result.models.includes(id)));
        onFetched?.();
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : t('settings.models.fetchFailed'),
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only refetch when the dialog opens or endpoint changes
  }, [open, baseUrl, apiKey, t]);

  const filtered = available.filter((id) =>
    id.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const allChecked =
    filtered.length > 0 && filtered.every((id) => checked.includes(id));

  function toggle(id: string): void {
    setChecked((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function toggleAll(): void {
    if (allChecked) {
      setChecked((prev) => prev.filter((id) => !filtered.includes(id)));
    } else {
      setChecked((prev) => [...new Set([...prev, ...filtered])]);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-[520px] gap-5 rounded-2xl p-6">
        <DialogHeader className="space-y-2">
          <DialogTitle className="text-lg font-normal">
            {t('settings.models.selectTitle')}
          </DialogTitle>
          <DialogDescription className="text-sm leading-relaxed">
            {t('settings.models.selectHint')}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-4">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('settings.models.search')}
            className="h-10 rounded-full border-input [border-width:0.5px] text-sm shadow-none placeholder:text-muted-foreground/70 focus-visible:ring-0"
          />
          <button
            type="button"
            onClick={toggleAll}
            className="shrink-0 cursor-pointer text-sm text-[#61666B] transition-colors hover:text-foreground dark:text-muted-foreground dark:hover:text-foreground"
          >
            {allChecked
              ? t('settings.models.clearAll')
              : t('settings.models.selectAll')}
          </button>
        </div>
        <div className="max-h-64 overflow-y-auto">
          {loading ? (
            <div className="flex flex-col items-center gap-2 py-6">
              <OteamMark animated className="size-7" />
              <p className="text-center text-sm text-muted-foreground">
                {t('settings.models.fetching')}
              </p>
            </div>
          ) : error ? (
            <p className="py-6 text-center text-sm text-destructive">{error}</p>
          ) : filtered.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t('settings.models.noMatch')}
            </p>
          ) : (
            <div className="space-y-1">
              {filtered.map((id) => (
                <label
                  key={id}
                  className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-[var(--oteam-nav-hover)]"
                >
                  <input
                    type="checkbox"
                    checked={checked.includes(id)}
                    onChange={() => toggle(id)}
                    className="size-4 cursor-pointer accent-foreground"
                  />
                  <span className="truncate">{id}</span>
                </label>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            className="h-10 rounded-xl px-5 text-sm font-normal"
            onClick={() => onOpenChange(false)}
          >
            {t('settings.cancel')}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-10 rounded-xl px-5 text-sm font-normal"
            onClick={() => {
              onApply(available.filter((id) => checked.includes(id)));
              onOpenChange(false);
            }}
          >
            {t('settings.models.updateList')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ReasoningHint() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <div
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={t('settings.models.reasoningHint')}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
      >
        <HelpCircle className="size-3.5" />
      </button>
      {open ? (
        <div
          role="tooltip"
          className="absolute bottom-full left-0 z-30 mb-2 w-[320px] rounded-xl border bg-popover p-3 text-xs font-normal leading-relaxed text-popover-foreground shadow-lg"
        >
          {t('settings.models.reasoningHint')}
        </div>
      ) : null}
    </div>
  );
}

function ModelRowCard({
  row,
  expanded,
  dragging,
  onChange,
  onToggle,
  onDelete,
  onDragStart,
}: {
  row: ModelRow;
  expanded: boolean;
  dragging: boolean;
  onChange: (patch: Partial<ModelDefinition>) => void;
  onToggle: () => void;
  onDelete: () => void;
  onDragStart: (event: ReactPointerEvent<HTMLSpanElement>) => void;
}) {
  const { t } = useI18n();
  return (
    <div
      data-model-row-uid={row.uid}
      className={cn(
        'rounded-2xl border bg-background transition-all',
        dragging && 'opacity-50 ring-1 ring-ring',
      )}
    >
      <div className="flex items-center gap-2 p-2">
        <span
          onPointerDown={onDragStart}
          aria-label={t('settings.models.drag')}
          className="touch-none cursor-grab px-1 text-muted-foreground hover:text-foreground active:cursor-grabbing"
        >
          <Grip className="size-4" />
        </span>
        <Input
          value={row.id}
          onChange={(event) => onChange({ id: event.target.value })}
          placeholder={t('settings.models.modelId')}
          className={cn(FIELD_INPUT, 'h-9 min-w-0 flex-1 rounded-xl')}
        />
        <Input
          value={row.name}
          onChange={(event) => onChange({ name: event.target.value })}
          placeholder={t('settings.models.displayName')}
          className={cn(FIELD_INPUT, 'h-9 min-w-0 flex-1 rounded-xl')}
        />
        <button
          type="button"
          onClick={onToggle}
          aria-label={
            expanded
              ? t('settings.models.collapse')
              : t('settings.models.expand')
          }
          className="cursor-pointer p-1 text-muted-foreground transition-colors hover:text-foreground"
        >
          {expanded ? (
            <ChevronDown className="size-4" />
          ) : (
            <ChevronRight className="size-4" />
          )}
        </button>
        <button
          type="button"
          onClick={onDelete}
          aria-label={t('settings.models.deleteModel')}
          className="cursor-pointer p-1 text-muted-foreground transition-colors hover:text-destructive"
        >
          <Trash2 className="size-4" />
        </button>
      </div>
      {expanded ? (
        <div className="space-y-3 border-t px-3 pb-3 pt-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className={FIELD_LABEL}>
                {t('settings.models.contextWindow')}
              </Label>
              <Input
                value={row.contextWindow}
                onChange={(event) =>
                  onChange({ contextWindow: event.target.value })
                }
                placeholder="1M"
                className={FIELD_INPUT}
              />
            </div>
            <div className="space-y-1.5">
              <Label className={FIELD_LABEL}>
                {t('settings.models.maxOutputTokens')}
              </Label>
              <Input
                value={row.maxOutputTokens}
                onChange={(event) =>
                  onChange({ maxOutputTokens: event.target.value })
                }
                placeholder="128K"
                className={FIELD_INPUT}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs text-[#61666B] dark:text-muted-foreground">
              {t('settings.models.inputType')}
            </p>
            <div className="flex items-center gap-6">
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={row.inputText}
                  onChange={(event) =>
                    onChange({ inputText: event.target.checked })
                  }
                  className="size-4 cursor-pointer accent-foreground"
                />
                {t('settings.models.inputText')}
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={row.inputImage}
                  onChange={(event) =>
                    onChange({ inputImage: event.target.checked })
                  }
                  className="size-4 cursor-pointer accent-foreground"
                />
                {t('settings.models.inputImage')}
              </label>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1 text-xs text-[#61666B] dark:text-muted-foreground">
              {t('settings.models.reasoning')}
              <ReasoningHint />
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={row.reasoning}
              aria-label={t('settings.models.reasoning')}
              onClick={() => onChange({ reasoning: !row.reasoning })}
              className={cn(
                'relative h-5 w-9 cursor-pointer rounded-full transition-colors',
                row.reasoning ? 'bg-foreground' : 'bg-muted',
              )}
            >
              <span
                className={cn(
                  'absolute left-0.5 top-0.5 size-4 rounded-full bg-background shadow transition-transform',
                  row.reasoning && 'translate-x-4',
                )}
              />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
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
  const [protocol, setProtocol] = useState(editor.protocol);
  const [baseUrl, setBaseUrl] = useState(editor.baseUrl);
  const [apiKey, setApiKey] = useState(editor.apiKey);
  const [showApiKey, setShowApiKey] = useState(false);
  const [verified, setVerified] = useState(editor.verified);
  const [modelRows, setModelRows] = useState<ModelRow[]>(() =>
    toRows(editor.models),
  );
  const [expandedUid, setExpandedUid] = useState<string | null>(null);
  const [dragUid, setDragUid] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const emptyModelIndex = modelRows.findIndex((row) => row.id.trim() === '');

  function updateRow(uid: string, patch: Partial<ModelDefinition>): void {
    setModelRows((prev) =>
      prev.map((row) => (row.uid === uid ? { ...row, ...patch } : row)),
    );
  }

  function deleteRow(uid: string): void {
    setModelRows((prev) => prev.filter((row) => row.uid !== uid));
    if (expandedUid === uid) setExpandedUid(null);
  }

  function addRow(): void {
    const row = emptyModel();
    setModelRows((prev) => [...prev, row]);
    setExpandedUid(row.uid);
  }

  function startDrag(
    uid: string,
    event: ReactPointerEvent<HTMLSpanElement>,
  ): void {
    event.preventDefault();
    setDragUid(uid);

    const move = (pointerEvent: PointerEvent): void => {
      pointerEvent.preventDefault();
      const rowElement = document
        .elementFromPoint(pointerEvent.clientX, pointerEvent.clientY)
        ?.closest<HTMLElement>('[data-model-row-uid]');
      const targetUid = rowElement?.dataset.modelRowUid;
      if (!targetUid || targetUid === uid) return;
      setModelRows((prev) => {
        const from = prev.findIndex((row) => row.uid === uid);
        const to = prev.findIndex((row) => row.uid === targetUid);
        if (from < 0 || to < 0 || from === to) return prev;
        const next = [...prev];
        const [item] = next.splice(from, 1);
        next.splice(to, 0, item);
        return next;
      });
    };

    const finish = (): void => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', finish);
      document.removeEventListener('pointercancel', finish);
      setDragUid(null);
    };

    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', finish);
  }

  function clearModels(): void {
    setModelRows([]);
    setExpandedUid(null);
  }

  async function save(): Promise<void> {
    if (modelRows.length === 0) {
      setError(t('settings.models.needModel'));
      return;
    }
    if (emptyModelIndex >= 0) {
      setError(t('settings.models.modelEmpty', { n: emptyModelIndex + 1 }));
      return;
    }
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
        protocol,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        model: modelRows[0]?.id.trim() ?? '',
        models: modelRows.map((item) => ({
          id: item.id.trim(),
          name: item.name.trim(),
          contextWindow: item.contextWindow.trim(),
          maxOutputTokens: item.maxOutputTokens.trim(),
          inputText: item.inputText,
          inputImage: item.inputImage,
          reasoning: item.reasoning,
        })),
        verified,
        enabled: editor.mode === 'edit' ? editor.enabled : true,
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
        <img
          src={editor.logo}
          alt=""
          className="size-5 shrink-0 rounded object-contain"
        />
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
        {editor.custom ? (
          <div className="space-y-1.5">
            <Label
              htmlFor="model-provider-protocol"
              className={FIELD_LABEL}
            >
              {t('settings.models.protocol')}
            </Label>
            <div className="relative">
              <select
                id="model-provider-protocol"
                value={protocol}
                onChange={(event) => setProtocol(event.target.value)}
                className={cn(
                  FIELD_INPUT,
                  'w-full cursor-pointer appearance-none pr-8',
                )}
              >
                <option value="openai-chat">
                  {t('settings.models.protocolOpenaiChat')}
                </option>
                <option value="openai-responses">
                  {t('settings.models.protocolOpenaiResponses')}
                </option>
                <option value="anthropic-messages">
                  {t('settings.models.protocolAnthropic')}
                </option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            </div>
          </div>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="model-provider-api-key" className={FIELD_LABEL}>
            {t('settings.models.apiKey')}
          </Label>
          <div className="relative">
            <Input
              id="model-provider-api-key"
              className={cn(FIELD_INPUT, apiKey.length > 0 && 'pr-9')}
              type={showApiKey ? 'text' : 'password'}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder="sk-..."
              autoComplete="off"
            />
            {apiKey.length > 0 ? (
              <button
                type="button"
                aria-label={
                  showApiKey
                    ? t('settings.models.hideApiKey')
                    : t('settings.models.showApiKey')
                }
                onClick={() => setShowApiKey((value) => !value)}
                className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer p-1 text-muted-foreground transition-colors hover:text-foreground"
              >
                {showApiKey ? (
                  <EyeOff className="size-4" />
                ) : (
                  <Eye className="size-4" />
                )}
              </button>
            ) : null}
          </div>
        </div>
        <div className="border-t" />

        <div className="space-y-2">
          <div className="grid grid-cols-3 items-center gap-2">
            <Label className={FIELD_LABEL}>{t('settings.models.catalog')}</Label>
            <button
              type="button"
              disabled={modelRows.length === 0}
              title={t('settings.models.clearModels')}
              onClick={clearModels}
              className="justify-self-center cursor-pointer text-xs text-[#61666B] transition-colors hover:text-foreground disabled:cursor-default disabled:opacity-50 dark:text-muted-foreground dark:hover:text-foreground"
            >
              {t('settings.models.model')}
            </button>
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="justify-self-end cursor-pointer text-xs text-[#61666B] transition-colors hover:text-foreground dark:text-muted-foreground dark:hover:text-foreground"
            >
              {t('settings.models.fetch')}
            </button>
          </div>
          {modelRows.length > 0 ? (
            <div className="space-y-2">
              {modelRows.map((item) => (
                <ModelRowCard
                  key={item.uid}
                  row={item}
                  expanded={expandedUid === item.uid}
                  dragging={dragUid === item.uid}
                  onChange={(patch) => updateRow(item.uid, patch)}
                  onToggle={() =>
                    setExpandedUid(
                      expandedUid === item.uid ? null : item.uid,
                    )
                  }
                  onDelete={() => deleteRow(item.uid)}
                  onDragStart={(event) => startDrag(item.uid, event)}
                />
              ))}
            </div>
          ) : null}
          <Button
            type="button"
            variant="outline"
            className="h-9 rounded-xl px-4 text-xs font-normal"
            onClick={addRow}
          >
            <Plus className="size-3.5" />
            {t('settings.models.addModel')}
          </Button>
          {emptyModelIndex >= 0 ? (
            <p className="text-xs text-destructive">
              {t('settings.models.modelEmpty', { n: emptyModelIndex + 1 })}
            </p>
          ) : null}
        </div>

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
            disabled={saving || emptyModelIndex >= 0}
            onClick={() => void save()}
          >
            {saving ? t('settings.saving') : t('settings.save')}
          </Button>
        </div>
      </div>
      <ModelPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        baseUrl={baseUrl}
        apiKey={apiKey}
        selected={modelRows.map((item) => item.id).filter(Boolean)}
        onFetched={() => setVerified(true)}
        onApply={(ids) => {
          const existing = new Map(modelRows.map((row) => [row.id, row]));
          const next = ids.map(
            (id) => existing.get(id) ?? emptyModel({ id, name: id }),
          );
          setModelRows(next);
          setExpandedUid(null);
        }}
      />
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
    <div
      data-provider-key={row.key}
      className="flex items-center gap-3 rounded-2xl border bg-background px-5 py-4"
    >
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
          row.verified ? 'bg-green-500' : 'bg-muted-foreground/40',
        )}
        title={
          row.verified
            ? t('settings.models.networkTested')
            : t('settings.models.networkUntested')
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
  const [deleteTarget, setDeleteTarget] = useState<ModelProviderConfig | null>(
    null,
  );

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
    notifyModelsUpdated();
  }

  async function handleDelete(row: ModelProviderConfig): Promise<void> {
    setError('');
    try {
      await api.deleteModelProvider(row.key);
      setRows((prev) => prev.filter((item) => item.key !== row.key));
      notifyModelsUpdated();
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
              onDelete={() => setDeleteTarget(row)}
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
                    <span className="min-w-0 flex-1 truncate">
                      {provider.name}
                    </span>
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

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-[520px] gap-5 rounded-2xl p-6">
          <DialogHeader className="space-y-3">
            <DialogTitle className="text-lg font-normal">
              {t('settings.models.deleteTitle', {
                name: deleteTarget?.name ?? '',
              })}
            </DialogTitle>
            <DialogDescription className="text-sm">
              {t('settings.models.deleteHint', {
                name: deleteTarget?.name ?? '',
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              className="h-10 rounded-xl px-5 text-sm font-normal"
              onClick={() => setDeleteTarget(null)}
            >
              {t('settings.cancel')}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-10 rounded-xl border-destructive/40 px-5 text-sm font-normal text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => {
                const target = deleteTarget;
                setDeleteTarget(null);
                if (target) void handleDelete(target);
              }}
            >
              {t('settings.models.deleteConfirm', {
                name: deleteTarget?.name ?? '',
              })}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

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
