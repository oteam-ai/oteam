'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AcpAuthScope,
  AcpLoginSession,
  AcpModelOption,
  AcpPresetStatus,
  User,
} from '@oteam/shared';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Plug,
  Plus,
  RefreshCw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getAgentLogo, notifyAgentsUpdated } from '@/lib/agent-logo';
import { api } from '@/lib/api';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

export function AcpIcon({ className }: { className?: string }) {
  return <Plug className={className} />;
}

function ProviderLogo({ item }: { item: Pick<AcpPresetStatus, 'agentSlug' | 'presetId'> }) {
  const logo = getAgentLogo({
    slug: item.agentSlug,
    presetId: item.presetId,
    adapter: 'acp',
  });
  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={logo ?? '/brand/providers/custom-provider.svg'}
      alt=""
      className="size-5 shrink-0 rounded-md object-contain"
    />
  );
}

function ToggleSwitch({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-[#4176E6] dark:bg-[#5B8DEF]' : 'bg-muted-foreground/30',
      )}
    >
      <span
        className={cn(
          'inline-block size-3.5 rounded-full bg-white shadow-sm transition-transform',
          checked ? 'translate-x-[18px]' : 'translate-x-[3px]',
        )}
      />
    </button>
  );
}

const THINKING_LEVEL_REGEX = /\s*\((Minimal|Low|Medium|High|XHigh|Extra|Max)\)\s*$/i;
const LEVEL_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'extra', 'max'];

interface MergedModelGroup {
  key: string;
  baseName: string;
  modelIds: string[];
  levels: string[];
}

function groupDiscoveredModels(models: AcpModelOption[]): MergedModelGroup[] {
  const map = new Map<string, MergedModelGroup>();
  for (const m of models) {
    const match = THINKING_LEVEL_REGEX.exec(m.name.trim());
    const baseName = match ? m.name.slice(0, match.index).trim() : m.name.trim();
    const level = match ? match[1] : null;
    const key = match ? `base::${baseName}` : `id::${m.modelId}`;
    const existing = map.get(key);
    if (existing) {
      existing.modelIds.push(m.modelId);
      if (level && !existing.levels.includes(level)) {
        existing.levels.push(level);
      }
    } else {
      map.set(key, {
        key,
        baseName,
        modelIds: [m.modelId],
        levels: level ? [level] : [],
      });
    }
  }
  const result = Array.from(map.values());
  for (const g of result) {
    g.levels.sort((a, b) => {
      const ia = LEVEL_ORDER.indexOf(a.toLowerCase());
      const ib = LEVEL_ORDER.indexOf(b.toLowerCase());
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }
  return result;
}

function slugifyName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `acp-${base || 'custom'}-${Date.now().toString(36).slice(-4)}`;
}

type ViewMode =
  | { kind: 'list' }
  | { kind: 'detail'; slug: string }
  | { kind: 'add' };

export function AcpSection({ user }: { user: User | null }) {
  const { t } = useI18n();
  const [statuses, setStatuses] = useState<AcpPresetStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [view, setView] = useState<ViewMode>({ kind: 'list' });
  const [saving, setSaving] = useState(false);

  // Edit form state for selected provider
  const [editName, setEditName] = useState('');
  const [editCommand, setEditCommand] = useState('');
  const [editArgs, setEditArgs] = useState<string[]>([]);
  const [editScope, setEditScope] = useState<AcpAuthScope>('host');
  const [editAllowedModels, setEditAllowedModels] = useState<string[]>([]);
  const [discoveredModels, setDiscoveredModels] = useState<AcpModelOption[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  // New custom ACP form state
  const [newName, setNewName] = useState('');
  const [newCommand, setNewCommand] = useState('');
  const [newArgs, setNewArgs] = useState<string[]>(['--acp']);
  const [newScope, setNewScope] = useState<AcpAuthScope>('host');

  // External login session state
  const [loginSession, setLoginSession] = useState<AcpLoginSession | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadStatuses = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await api.acpStatus();
      setStatuses(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.acp.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadStatuses();
  }, [loadStatuses]);

  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const selected =
    view.kind === 'detail'
      ? (statuses.find((s) => s.agentSlug === view.slug) ?? null)
      : null;

  useEffect(() => {
    if (!selected) return;
    setEditName(selected.name);
    setEditCommand(selected.command);
    setEditArgs(selected.args.length > 0 ? [...selected.args] : []);
    setEditScope(selected.authScope);
    setEditAllowedModels(selected.allowedModels ? [...selected.allowedModels] : []);
    setDiscoveredModels([]);
  }, [selected]);

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const handleFetchModels = async (agentId: string) => {
    setLoadingModels(true);
    setError('');
    try {
      const res = await api.acpModels(agentId, true);
      setDiscoveredModels(res.models);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingModels(false);
    }
  };

  const toggleAllowedModelGroup = (modelIds: string[]) => {
    setEditAllowedModels((prev) => {
      const allSelected = modelIds.every((id) => prev.includes(id));
      if (allSelected) {
        const removeSet = new Set(modelIds);
        return prev.filter((id) => !removeSet.has(id));
      }
      return Array.from(new Set([...prev, ...modelIds]));
    });
  };

  const handleToggleEnabled = async (item: AcpPresetStatus) => {
    if (!item.agentId || !user?.isAdmin) return;
    setSaving(true);
    setError('');
    try {
      await api.updateAgent(item.agentId, { enabled: !item.enabled });
      await loadStatuses();
      notifyAgentsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSelected = async () => {
    if (!selected?.agentId || !user?.isAdmin) return;
    setSaving(true);
    setError('');
    try {
      await api.updateAgent(selected.agentId, {
        name: editName.trim() || selected.name,
        config: {
          ...(selected.presetId ? { preset: selected.presetId } : {}),
          command: editCommand.trim(),
          args: editArgs.map((a) => a.trim()).filter(Boolean),
          allowedModels: editAllowedModels,
          authScope: editScope,
        },
      });
      await loadStatuses();
      notifyAgentsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustom = async (item: AcpPresetStatus) => {
    if (!item.custom || !item.agentId || !user?.isAdmin) return;
    setSaving(true);
    setError('');
    try {
      await api.deleteAgent(item.agentId);
      setView({ kind: 'list' });
      await loadStatuses();
      notifyAgentsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCustom = async () => {
    if (!user?.isAdmin) return;
    const name = newName.trim();
    const command = newCommand.trim();
    if (!name || !command) {
      setError(t('settings.acp.customRequired'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      const created = await api.createAgent({
        slug: slugifyName(name),
        name,
        description: `${name} (ACP)`,
        adapter: 'acp',
        enabled: true,
        config: {
          command,
          args: newArgs.map((a) => a.trim()).filter(Boolean),
          authScope: newScope,
        },
      });
      setNewName('');
      setNewCommand('');
      setNewArgs(['--acp']);
      setNewScope('host');
      await loadStatuses();
      setView({ kind: 'detail', slug: created.slug });
      notifyAgentsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleStartLogin = async (item: AcpPresetStatus) => {
    if (!item.presetId) return;
    stopPolling();
    setError('');
    const scope: AcpAuthScope = user?.isAdmin ? item.authScope : 'user';
    try {
      const session = await api.startAcpLogin(item.presetId, scope);
      setLoginSession(session);
      if (session.status === 'pending') {
        pollRef.current = setInterval(async () => {
          try {
            const latest = await api.getAcpLogin(session.sessionId);
            setLoginSession(latest);
            if (latest.status !== 'pending') {
              stopPolling();
              if (latest.status === 'completed') {
                void loadStatuses();
              }
            }
          } catch {
            stopPolling();
          }
        }, 1500);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelLogin = async () => {
    if (!loginSession) return;
    stopPolling();
    try {
      await api.cancelAcpLogin(loginSession.sessionId);
    } catch {
      // ignore
    }
    setLoginSession(null);
  };

  const statusMeta = (item: AcpPresetStatus) => {
    if (!item.enabled) {
      return {
        label: t('settings.models.statusDisabled'),
        dot: 'bg-muted-foreground/40',
      };
    }
    if (item.readiness === 'ready') {
      return {
        label: t('settings.acp.ready'),
        dot: 'bg-emerald-500',
      };
    }
    if (item.readiness === 'unauthenticated') {
      return {
        label: t('settings.acp.unauthenticated'),
        dot: 'bg-amber-500',
      };
    }
    return {
      label: t('settings.acp.notInstalled'),
      dot: 'bg-muted-foreground/50',
    };
  };

  // --- Detail View (full width, matching ModelsSection) ---
  if (view.kind === 'detail' && selected) {
    const meta = statusMeta(selected);
    const mergedGroups = groupDiscoveredModels(discoveredModels);

    return (
      <div className="min-w-0 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setView({ kind: 'list' });
              setError('');
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ChevronLeft className="size-4" />
            {t('settings.models.back')}
          </button>

          <div className="flex items-center gap-2">
            {user?.isAdmin && selected.agentId ? (
              <ToggleSwitch
                checked={selected.enabled}
                disabled={saving}
                onChange={() => void handleToggleEnabled(selected)}
              />
            ) : null}
            {selected.custom && user?.isAdmin ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => void handleDeleteCustom(selected)}
                className="h-7 px-2 text-destructive hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <ProviderLogo item={selected} />
          <div className="min-w-0">
            <h3 className="truncate text-base font-medium">{selected.name}</h3>
            <p className="truncate text-xs text-muted-foreground">{selected.description}</p>
          </div>
        </div>

        {error ? (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        ) : null}

        {/* Status & External Auth card */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-muted/25 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-xs font-medium">
              <span className={cn('size-2 shrink-0 rounded-full', meta.dot)} />
              <span>{meta.label}</span>
            </div>
            <div className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
              {selected.installed ? selected.loginCommand : selected.installHint}
            </div>
          </div>
          {selected.presetId && selected.installed ? (
            <Button
              type="button"
              size="sm"
              variant={selected.authenticated ? 'outline' : 'default'}
              onClick={() => void handleStartLogin(selected)}
              disabled={loginSession?.status === 'pending'}
              className="shrink-0 whitespace-nowrap"
            >
              {selected.authenticated ? t('settings.acp.relogin') : t('settings.acp.login')}
            </Button>
          ) : null}
        </div>

        {/* Active external login panel */}
        {loginSession && loginSession.presetId === selected.presetId ? (
          <div className="space-y-2.5 rounded-2xl border bg-muted/20 p-3.5">
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="flex items-center gap-1.5">
                {loginSession.status === 'pending' ? (
                  <Loader2 className="size-3.5 animate-spin text-primary" />
                ) : loginSession.status === 'completed' ? (
                  <CheckCircle2 className="size-3.5 text-emerald-500" />
                ) : (
                  <XCircle className="size-3.5 text-destructive" />
                )}
                {t('settings.acp.loginTitle')}
              </span>
              <button
                type="button"
                onClick={() => void handleCancelLogin()}
                className="cursor-pointer text-muted-foreground hover:text-foreground"
              >
                {loginSession.status === 'pending'
                  ? t('settings.acp.cancel')
                  : t('settings.acp.close')}
              </button>
            </div>
            {loginSession.authUrl ? (
              <a
                href={loginSession.authUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#4176E6] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
              >
                <ExternalLink className="size-3" />
                {t('settings.acp.openAuthUrl')}
              </a>
            ) : null}
            {loginSession.deviceCode ? (
              <div className="text-xs">
                <span className="text-muted-foreground">{t('settings.acp.deviceCode')}: </span>
                <code className="rounded bg-background px-1.5 py-0.5 font-mono font-semibold">
                  {loginSession.deviceCode}
                </code>
              </div>
            ) : null}
            {loginSession.error ? (
              <p className="text-xs text-destructive">{loginSession.error}</p>
            ) : null}
            {loginSession.output ? (
              <pre className="max-h-32 overflow-auto rounded-lg bg-background/80 p-2 font-mono text-[11px] text-muted-foreground whitespace-pre-wrap break-all">
                {loginSession.output}
              </pre>
            ) : null}
          </div>
        ) : null}

        {/* Admin Runtime & Model Allowlist settings */}
        {user?.isAdmin && selected.agentId ? (
          <div className="space-y-4 rounded-2xl border bg-card p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">{t('settings.acp.displayName')}</span>
                <Input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="h-8 text-xs"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">{t('settings.acp.authScope')}</span>
                <select
                  value={editScope}
                  onChange={(e) => setEditScope(e.target.value as AcpAuthScope)}
                  className="h-8 w-full rounded-md border bg-background px-2.5 text-xs"
                >
                  <option value="host">{t('settings.acp.scopeHost')}</option>
                  <option value="user">{t('settings.acp.scopeUser')}</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">{t('settings.acp.executable')}</span>
              <Input
                value={editCommand}
                onChange={(e) => setEditCommand(e.target.value)}
                className="h-8 font-mono text-xs"
              />
            </label>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{t('settings.acp.args')}</span>
                <button
                  type="button"
                  onClick={() => setEditArgs((prev) => [...prev, ''])}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] hover:bg-accent"
                >
                  <Plus className="size-3" />
                  {t('settings.acp.addArg')}
                </button>
              </div>
              <div className="space-y-1.5">
                {editArgs.map((arg, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <Input
                      value={arg}
                      onChange={(e) =>
                        setEditArgs((prev) =>
                          prev.map((v, i) => (i === idx ? e.target.value : v)),
                        )
                      }
                      className="h-8 min-w-0 flex-1 font-mono text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditArgs((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Allowed models allowlist */}
            <div className="space-y-2.5 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium">{t('settings.acp.allowedModels')}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {t('settings.acp.allowedModelsHint')}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {editAllowedModels.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setEditAllowedModels([])}
                      className="shrink-0 cursor-pointer whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      {t('settings.acp.allowAllModels')}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={loadingModels || !selected.installed}
                    onClick={() => void handleFetchModels(selected.agentId!)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] hover:bg-accent disabled:opacity-50"
                  >
                    {loadingModels ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <RefreshCw className="size-3" />
                    )}
                    {t('settings.acp.fetchModels')}
                  </button>
                </div>
              </div>

              {mergedGroups.length > 0 ? (
                <div className="max-h-52 space-y-1 overflow-y-auto rounded-xl border bg-muted/15 p-2">
                  {mergedGroups.map((group) => {
                    const checked = group.modelIds.some((id) =>
                      editAllowedModels.includes(id),
                    );
                    return (
                      <label
                        key={group.key}
                        className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-xs hover:bg-accent/60"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAllowedModelGroup(group.modelIds)}
                            className="size-3.5 shrink-0 rounded accent-[#4176E6]"
                          />
                          <span className="truncate font-medium">{group.baseName}</span>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {group.levels.length > 0
                            ? group.levels.join(' · ')
                            : group.modelIds[0]}
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : editAllowedModels.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {editAllowedModels.map((id) => (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 font-mono text-[11px]"
                    >
                      {id}
                      <button
                        type="button"
                        onClick={() => toggleAllowedModelGroup([id])}
                        className="cursor-pointer text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="flex justify-end pt-1">
              <Button
                type="button"
                size="sm"
                disabled={saving}
                onClick={() => void handleSaveSelected()}
              >
                {t('settings.acp.save')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  // --- Add Custom ACP View (full width) ---
  if (view.kind === 'add') {
    return (
      <div className="min-w-0 space-y-5">
        <button
          type="button"
          onClick={() => {
            setView({ kind: 'list' });
            setError('');
          }}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
          {t('settings.models.back')}
        </button>

        <h3 className="text-base font-medium">{t('settings.acp.addCustom')}</h3>

        {error ? (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        ) : null}

        <div className="space-y-4 rounded-2xl border bg-card p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">{t('settings.acp.displayName')}</span>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="QoderCN / OpenCode"
                className="h-8 text-xs"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">{t('settings.acp.authScope')}</span>
              <select
                value={newScope}
                onChange={(e) => setNewScope(e.target.value as AcpAuthScope)}
                className="h-8 w-full rounded-md border bg-background px-2.5 text-xs"
              >
                <option value="host">{t('settings.acp.scopeHost')}</option>
                <option value="user">{t('settings.acp.scopeUser')}</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">{t('settings.acp.executable')}</span>
            <Input
              value={newCommand}
              onChange={(e) => setNewCommand(e.target.value)}
              placeholder="qodercn"
              className="h-8 font-mono text-xs"
            />
          </label>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{t('settings.acp.args')}</span>
              <button
                type="button"
                onClick={() => setNewArgs((prev) => [...prev, ''])}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] hover:bg-accent"
              >
                <Plus className="size-3" />
                {t('settings.acp.addArg')}
              </button>
            </div>
            <div className="space-y-1.5">
              {newArgs.map((arg, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <Input
                    value={arg}
                    onChange={(e) =>
                      setNewArgs((prev) =>
                        prev.map((v, i) => (i === idx ? e.target.value : v)),
                      )
                    }
                    placeholder="--acp"
                    className="h-8 min-w-0 flex-1 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setNewArgs((prev) => prev.filter((_, i) => i !== idx))}
                    className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => void handleCreateCustom()}
            >
              {t('settings.acp.create')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // --- List View (full width cards, matching ModelsSection) ---
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-medium">{t('settings.acp')}</h2>
            <span className="rounded-full bg-[#4176E6]/10 px-2 py-0.5 text-[11px] font-medium text-[#4176E6] dark:bg-[#7AAAFF]/15 dark:text-[#7AAAFF]">
              Beta
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t('settings.acp.hint')}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadStatuses()}
            disabled={loading}
            className="gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            {t('settings.acp.refresh')}
          </Button>
          {user?.isAdmin ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setView({ kind: 'add' });
                setError('');
              }}
              className="gap-1 whitespace-nowrap"
            >
              <Plus className="size-3.5" />
              {t('settings.acp.addCustom')}
            </Button>
          ) : null}
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      ) : null}

      {loading && statuses.length === 0 ? (
        <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t('settings.acp.checking')}
        </div>
      ) : (
        <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border bg-card">
          {statuses.map((item) => {
            const meta = statusMeta(item);
            return (
              <div
                key={item.agentSlug}
                onClick={() => {
                  setView({ kind: 'detail', slug: item.agentSlug });
                  setError('');
                }}
                className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-accent/40"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <ProviderLogo item={item} />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{item.name}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span className={cn('size-1.5 shrink-0 rounded-full', meta.dot)} />
                      <span className="truncate">{meta.label}</span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  {user?.isAdmin && item.agentId ? (
                    <ToggleSwitch
                      checked={item.enabled}
                      disabled={saving}
                      onChange={() => void handleToggleEnabled(item)}
                    />
                  ) : null}
                  <ChevronRight className="size-4 text-muted-foreground" />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
