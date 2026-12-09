'use client';

import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { McpMarketEntry, McpServerView } from '@oteam/shared';
import { ChevronDown, ExternalLink, Globe, Loader2, Lock, SquareTerminal, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { api, pollMcpTest } from '@/lib/api';
import { notifyMcpUpdated } from '@/lib/mcp-events';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { McpPlug } from './mcp-icon';

const FIELD_LABEL =
  'text-xs font-normal leading-none text-[#61666B] dark:text-muted-foreground';
const FIELD_INPUT =
  'h-9 rounded-lg border-input [border-width:0.5px] text-xs text-foreground shadow-none placeholder:text-muted-foreground/70 focus-visible:border-foreground/30 focus-visible:ring-0';
const FIELD_AREA = cn(FIELD_INPUT, 'h-auto min-h-[72px]');

/** Browsers surface dropped connections as TypeError with engine-specific text. */
function isNetworkError(err: unknown): boolean {
  return (
    err instanceof TypeError ||
    (err instanceof Error && /NetworkError|Failed to fetch|Load failed/i.test(err.message))
  );
}

/** Card style shared by the visibility / transport radiogroups (matches knowledge). */
function radioCardClass(active: boolean, locked: boolean): string {
  return cn(
    'flex items-start gap-2.5 rounded-xl border-[0.5px] px-3 py-2.5 text-left text-sm transition-colors',
    locked
      ? 'cursor-not-allowed border-[#D9DCE1] bg-background opacity-60 dark:border-[#43454A]'
      : 'cursor-pointer',
    active
      ? 'border-transparent bg-[var(--oteam-nav-hover)] text-foreground'
      : locked
        ? 'text-muted-foreground'
        : 'border-[#D9DCE1] bg-background text-muted-foreground hover:bg-[var(--oteam-nav-hover)] hover:text-foreground dark:border-[#43454A]',
  );
}

const TRANSPORT_OPTIONS = [
  {
    key: 'stdio',
    Icon: SquareTerminal,
    title: 'settings.mcp.transportStdio',
    hint: 'settings.mcp.transportStdioHint',
  },
  {
    key: 'http',
    Icon: Globe,
    title: 'settings.mcp.transportHttp',
    hint: 'settings.mcp.transportHttpHint',
  },
] as const;

interface TransportSelectProps {
  value: 'stdio' | 'http';
  onChange: (value: 'stdio' | 'http') => void;
  disabled?: boolean;
}

/** Custom select keeping icon + title + subtitle in trigger and options. */
function TransportSelect({ value, onChange, disabled }: TransportSelectProps): ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const current = TRANSPORT_OPTIONS.find((option) => option.key === value) ?? TRANSPORT_OPTIONS[0];
  const CurrentIcon = current.Icon;
  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={t('settings.mcp.transport')}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(FIELD_INPUT, 'flex h-auto w-full items-center gap-2.5 px-3 py-2 text-left')}
      >
        <CurrentIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-foreground">{t(current.title)}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{t(current.hint)}</span>
        </span>
        <ChevronDown
          className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
        />
      </button>
      {open ? (
        <div
          role="listbox"
          aria-label={t('settings.mcp.transport')}
          className="absolute left-0 right-0 top-full z-50 mt-1 rounded-lg border-input [border-width:0.5px] bg-background p-1 shadow-md"
        >
          {TRANSPORT_OPTIONS.map((option) => {
            const Icon = option.Icon;
            const active = option.key === value;
            return (
              <button
                key={option.key}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(option.key);
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors',
                  active
                    ? 'bg-[var(--oteam-nav-hover)] text-foreground'
                    : 'text-muted-foreground hover:bg-[var(--oteam-nav-hover)] hover:text-foreground',
                )}
              >
                <Icon className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0">
                  <span className="block font-medium">{t(option.title)}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{t(option.hint)}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** args: one argument per line (preserves spaces within an argument). */
function parseArgs(raw: string): string[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** env/headers: KEY=VALUE per line; value may contain '='. */
function parsePairs(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (key !== '') out[key] = value;
  }
  return out;
}

function formatPairs(record: Record<string, string>): string {
  return Object.entries(record)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
}

export type McpSetupMode = 'add' | 'edit' | 'quick';

export interface McpSetupDialogProps {
  mode: McpSetupMode;
  isAdmin: boolean;
  /** Existing server for `edit`. */
  server?: McpServerView | null;
  /** Market template for `quick`. */
  market?: McpMarketEntry | null;
  onClose: () => void;
  onSaved: (row: McpServerView) => void;
}

/**
 * Create / edit / quick-setup an MCP server. `quick` pre-fills the connection
 * from a market template and prompts for its credentials, then runs a
 * connection test so the server is ready for chat in one flow.
 */
export function McpSetupDialog({
  mode,
  isAdmin,
  server,
  market,
  onClose,
  onSaved,
}: McpSetupDialogProps): ReactElement {
  const { t } = useI18n();
  const quick = mode === 'quick' && market != null;
  const editing = mode === 'edit' && server != null;

  const [scope, setScope] = useState<'global' | 'user'>(
    editing ? server.scope : 'global',
  );
  const [name, setName] = useState(
    editing ? server.name : quick ? market.serverName : '',
  );
  const [description, setDescription] = useState(
    editing ? server.description : quick ? market.description : '',
  );
  const [transport, setTransport] = useState<'stdio' | 'http'>(
    editing ? server.transport : quick ? market.transport : 'stdio',
  );
  const [command, setCommand] = useState(
    editing ? server.command : quick ? market.command : '',
  );
  const [args, setArgs] = useState(
    editing ? server.args.join('\n') : quick ? market.args.join('\n') : '',
  );
  const [url, setUrl] = useState(editing ? server.url : quick ? market.url : '');
  const [env, setEnv] = useState(editing ? formatPairs(server.env) : '');
  const [headers, setHeaders] = useState(editing ? formatPairs(server.headers) : '');
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [enableMode, setEnableMode] = useState<'off' | 'private' | 'team'>(
    editing
      ? server.enabled
        ? server.scope === 'global' && !server.enabledFor
          ? 'team'
          : 'private'
        : 'off'
      : quick
        ? 'private'
        : 'off',
  );
  const teamAllowed = scope === 'global' && isAdmin;
  // An admin enabled this server for the whole team: the creator cannot change it.
  const teamLocked =
    editing &&
    !isAdmin &&
    server.scope === 'global' &&
    server.enabled &&
    server.enabledFor === null;
  const enableValue = teamLocked
    ? 'team'
    : enableMode === 'team' && !teamAllowed
      ? 'off'
      : enableMode;
  const [enableLockedOpen, setEnableLockedOpen] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [testError, setTestError] = useState('');
  const [created, setCreated] = useState<McpServerView | null>(null);

  const busy = saving || testing;

  function changeScope(next: 'global' | 'user'): void {
    setScope(next);
    if (next !== 'global' && enableMode === 'team') setEnableMode('off');
  }

  function setField(key: string, value: string): void {
    setFieldValues((prev) => ({ ...prev, [key]: value }));
  }

  async function save(): Promise<void> {
    const trimmedName = name.trim();
    if (!editing && trimmedName === '') {
      setError(t('settings.mcp.nameRequired'));
      return;
    }
    if (transport === 'stdio' && command.trim() === '') {
      setError(t('settings.mcp.commandRequired'));
      return;
    }
    if (transport === 'http' && url.trim() === '') {
      setError(t('settings.mcp.urlRequired'));
      return;
    }
    if (quick) {
      for (const field of market.fields) {
        if (field.required && (fieldValues[field.key] ?? '').trim() === '') {
          setError(t('mcp.setup.fieldRequired', { label: field.label }));
          return;
        }
      }
    }
    setSaving(true);
    setError('');
    setTestError('');
    try {
      let envRecord: Record<string, string>;
      let headerRecord: Record<string, string>;
      if (quick) {
        envRecord = {};
        headerRecord = {};
        for (const field of market.fields) {
          const value = (fieldValues[field.key] ?? '').trim();
          if (value === '') continue;
          if (field.in === 'env') envRecord[field.key] = value;
          else headerRecord[field.key] = value;
        }
      } else {
        envRecord = parsePairs(env);
        headerRecord = parsePairs(headers);
      }
      const connection =
        transport === 'stdio'
          ? { transport, command: command.trim(), args: parseArgs(args), env: envRecord }
          : { transport, url: url.trim(), headers: headerRecord };
      const enabledValue = enableValue !== 'off';
      const privateEnable = enableValue === 'private';
      const row = editing
        ? await api.updateMcpServer(server.id, {
            ...(scope !== server.scope ? { scope } : {}),
            description: description.trim(),
            ...(teamLocked ? {} : { enabled: enabledValue, privateEnable }),
            ...connection,
          })
        : await api.createMcpServer({
            scope,
            name: trimmedName,
            description: description.trim(),
            avatarUrl: quick ? (market?.avatarUrl ?? undefined) : undefined,
            enabled: enabledValue,
            privateEnable,
            ...connection,
          });
      notifyMcpUpdated();
      if (editing) {
        onSaved(row);
        onClose();
        return;
      }
      setCreated(row);
      setSaving(false);
      // New servers (especially quick-setup) verify immediately so they are
      // ready for chat; a failed test still leaves the server saved.
      setTesting(true);
      try {
        await api.testMcpServer(row.id);
        await pollMcpTest(row.id);
        const fresh = await api.mcpServer(row.id).catch(() => row);
        notifyMcpUpdated();
        onSaved(fresh);
        onClose();
      } catch (err) {
        setTestError(
          isNetworkError(err) ? t('mcp.setup.networkInterrupted') : err instanceof Error ? err.message : t('mcp.setup.testFailed'),
        );
        setTesting(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.updateFailed'));
      setSaving(false);
    }
  }

  function finish(): void {
    if (created !== null) {
      onSaved(created);
      notifyMcpUpdated();
    }
    onClose();
  }

  const title = editing
    ? t('mcp.setup.titleEdit', { name: server.name })
    : quick
      ? t('mcp.setup.titleQuick', { name: market.name })
      : t('mcp.setup.titleAdd');

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent
        hideClose
        className="flex max-h-[90dvh] w-[calc(100vw-1.5rem)] max-w-lg flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:rounded-3xl"
      >
        <DialogHeader className="shrink-0 space-y-1.5 border-b px-5 py-4">
          <DialogTitle className="flex items-center gap-2 text-base font-normal">
            <McpPlug className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate">{title}</span>
          </DialogTitle>
          {quick ? (
            <DialogDescription className="text-xs leading-relaxed">
              {t('mcp.setup.quickHint')}
            </DialogDescription>
          ) : null}
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <div className="space-y-1.5">
            <Label className={FIELD_LABEL}>{t('settings.mcp.scope')}</Label>
            <div
              className="grid grid-cols-2 gap-2"
              role="radiogroup"
              aria-label={t('settings.mcp.scope')}
            >
              {(['user', 'global'] as const).map((option) => {
                const active = scope === option;
                // A team server cannot be changed back to private.
                const downgradeLocked = editing && server.scope === 'global' && option === 'user';
                const locked = busy || downgradeLocked;
                const Icon = option === 'user' ? Lock : Users;
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-disabled={locked}
                    disabled={locked}
                    onClick={() => changeScope(option)}
                    className={radioCardClass(active, locked)}
                  >
                    <Icon className="mt-0.5 size-4 shrink-0" />
                    <span className="min-w-0">
                      <span className="block font-medium">
                        {t(option === 'user' ? 'settings.mcp.scopeUser' : 'settings.mcp.scopeGlobal')}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {t(
                          option === 'user'
                            ? downgradeLocked
                              ? 'settings.mcp.scopePrivateLocked'
                              : 'settings.mcp.scopeUserHint'
                            : 'settings.mcp.scopeGlobalHint',
                        )}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {!editing ? (
            <div className="space-y-1.5">
              <Label htmlFor="mcp-name" className={FIELD_LABEL}>
                {t('settings.mcp.name')}
              </Label>
              <Input
                id="mcp-name"
                className={FIELD_INPUT}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="playwright"
                disabled={busy}
              />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="mcp-description" className={FIELD_LABEL}>
              {t('settings.mcp.description')}
            </Label>
            <Input
              id="mcp-description"
              className={FIELD_INPUT}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t('settings.mcp.descriptionPlaceholder')}
              disabled={busy}
            />
          </div>

          {quick && market.fields.length > 0 ? (
            <div className="space-y-3 rounded-xl border-[0.5px] border-input bg-muted/20 p-3">
              {market.fields.map((field) => (
                <div key={field.key} className="space-y-1.5">
                  <Label htmlFor={`mcp-field-${field.key}`} className={FIELD_LABEL}>
                    {field.label}
                    {field.required ? <span className="text-destructive"> *</span> : null}
                  </Label>
                  <Input
                    id={`mcp-field-${field.key}`}
                    type={field.secret ? 'password' : 'text'}
                    className={FIELD_INPUT}
                    value={fieldValues[field.key] ?? ''}
                    onChange={(event) => setField(field.key, event.target.value)}
                    placeholder={field.placeholder}
                    autoComplete="off"
                    disabled={busy}
                  />
                  {field.hint ? (
                    <p className="text-[11px] leading-relaxed text-muted-foreground">{field.hint}</p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label className={FIELD_LABEL}>{t('settings.mcp.transport')}</Label>
            <TransportSelect value={transport} onChange={setTransport} disabled={busy} />
          </div>

          {transport === 'stdio' ? (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="mcp-command" className={FIELD_LABEL}>
                  {t('settings.mcp.command')}
                </Label>
                <Input
                  id="mcp-command"
                  className={FIELD_INPUT}
                  value={command}
                  onChange={(event) => setCommand(event.target.value)}
                  placeholder="npx"
                  disabled={busy}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mcp-args" className={FIELD_LABEL}>
                  {t('settings.mcp.args')}
                </Label>
                <Textarea
                  id="mcp-args"
                  className={cn(FIELD_AREA, 'w-full resize-y p-2.5 font-mono')}
                  value={args}
                  onChange={(event) => setArgs(event.target.value)}
                  placeholder={'-y\n@modelcontextprotocol/server-everything'}
                  disabled={busy}
                />
                <p className="text-[11px] text-muted-foreground">{t('settings.mcp.argsHint')}</p>
              </div>
              {!quick ? (
                <div className="space-y-1.5">
                  <Label htmlFor="mcp-env" className={FIELD_LABEL}>
                    {t('settings.mcp.env')}
                  </Label>
                  <Textarea
                    id="mcp-env"
                    className={cn(FIELD_AREA, 'w-full resize-y p-2.5 font-mono')}
                    value={env}
                    onChange={(event) => setEnv(event.target.value)}
                    placeholder={'GITHUB_TOKEN=ghp_...'}
                    disabled={busy}
                  />
                  <p className="text-[11px] text-muted-foreground">{t('settings.mcp.envHint')}</p>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="mcp-url" className={FIELD_LABEL}>
                  {t('settings.mcp.url')}
                </Label>
                <Input
                  id="mcp-url"
                  className={FIELD_INPUT}
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="https://mcp.example.com/mcp"
                  disabled={busy}
                />
              </div>
              {!quick ? (
                <div className="space-y-1.5">
                  <Label htmlFor="mcp-headers" className={FIELD_LABEL}>
                    {t('settings.mcp.headers')}
                  </Label>
                  <Textarea
                    id="mcp-headers"
                    className={cn(FIELD_AREA, 'w-full resize-y p-2.5 font-mono')}
                    value={headers}
                    onChange={(event) => setHeaders(event.target.value)}
                    placeholder={'Authorization=Bearer ...'}
                    disabled={busy}
                  />
                  <p className="text-[11px] text-muted-foreground">{t('settings.mcp.headersHint')}</p>
                </div>
              ) : null}
            </>
          )}

          <div className="flex items-center justify-between gap-3 pt-3">
            <span className="text-xs text-[#61666B] dark:text-muted-foreground">
              {t('settings.mcp.enabled')}
            </span>
            <div
              role="radiogroup"
              aria-label={t('settings.mcp.enabled')}
              className="inline-flex items-center rounded-lg border-input [border-width:0.5px] p-0.5"
            >
              {(['off', 'private', 'team'] as const).map((mode) => {
                const locked = teamLocked || (mode === 'team' ? !teamAllowed : false);
                const active = enableValue === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-disabled={locked || busy}
                    disabled={!teamLocked && (locked || busy)}
                    onClick={() => {
                      if (teamLocked) {
                        setEnableLockedOpen(true);
                        return;
                      }
                      setEnableMode(mode);
                    }}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-xs transition-colors',
                      locked
                        ? 'cursor-not-allowed text-muted-foreground/50'
                        : active
                          ? 'cursor-pointer bg-[var(--oteam-nav-hover)] text-foreground'
                          : 'cursor-pointer text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t(
                      mode === 'off'
                        ? 'settings.mcp.enableOff'
                        : mode === 'private'
                          ? 'settings.mcp.enablePrivate'
                          : 'settings.mcp.enabledTeam',
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {quick && market.homepage ? (
            <a
              href={market.homepage}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            >
              <ExternalLink className="size-3" />
              {t('mcp.setup.homepage')}
            </a>
          ) : null}

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          {testing ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              {t('mcp.setup.testing')}
            </p>
          ) : null}
          {testError ? (
            <div className="space-y-1 rounded-lg border-[0.5px] border-destructive/40 bg-destructive/5 p-2.5">
              <p className="text-xs text-destructive">{testError}</p>
              <p className="text-[11px] text-muted-foreground">{t('mcp.setup.testFailedHint')}</p>
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-3 border-t px-5 py-4">
          <Button
            type="button"
            variant="outline"
            className="h-10 rounded-xl px-5 text-sm font-normal"
            disabled={busy}
            onClick={onClose}
          >
            {t('settings.cancel')}
          </Button>
          {testError ? (
            <Button
              type="button"
              className="h-10 rounded-xl px-5 text-sm font-normal"
              onClick={finish}
            >
              {t('mcp.setup.done')}
            </Button>
          ) : (
            <Button
              type="button"
              className="h-10 rounded-xl px-5 text-sm font-normal"
              disabled={busy}
              onClick={() => void save()}
            >
              {saving ? t('settings.saving') : testing ? t('mcp.setup.testing') : t('settings.save')}
            </Button>
          )}
        </div>
      </DialogContent>

      <Dialog
        open={enableLockedOpen}
        onOpenChange={(open) => {
          if (!open) setEnableLockedOpen(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('mcp.detail.blockedTitle')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">{t('mcp.detail.teamLocked')}</p>
            <div className="flex justify-end">
              <Button type="button" onClick={() => setEnableLockedOpen(false)}>
                {t('mcp.detail.gotIt')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}