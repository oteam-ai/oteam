'use client';

import { useState, type ReactElement } from 'react';
import type { McpMarketEntry, McpServerView } from '@oteam/shared';
import { ChevronDown, ExternalLink, Loader2 } from 'lucide-react';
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
import { api } from '@/lib/api';
import { notifyMcpUpdated } from '@/lib/mcp-events';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { McpPlug } from './mcp-icon';

const FIELD_LABEL =
  'text-xs font-normal leading-none text-[#61666B] dark:text-muted-foreground';
const FIELD_INPUT =
  'h-9 rounded-lg border-input [border-width:0.5px] text-xs text-foreground shadow-none placeholder:text-muted-foreground/70 focus-visible:border-foreground/30 focus-visible:ring-0';
const FIELD_AREA =
  'min-h-[72px] rounded-lg border-input [border-width:0.5px] text-xs text-foreground shadow-none placeholder:text-muted-foreground/70 focus-visible:border-foreground/30 focus-visible:ring-0';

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
    editing ? server.scope : isAdmin && mode === 'add' ? 'global' : 'user',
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
  const [enabled, setEnabled] = useState(editing ? server.enabled : quick);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [testError, setTestError] = useState('');
  const [created, setCreated] = useState<McpServerView | null>(null);

  const busy = saving || testing;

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
      const row = editing
        ? await api.updateMcpServer(server.id, {
            description: description.trim(),
            enabled,
            ...connection,
          })
        : await api.createMcpServer({
            scope,
            name: trimmedName,
            description: description.trim(),
            enabled,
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
        notifyMcpUpdated();
        onSaved(row);
        onClose();
      } catch (err) {
        setTestError(err instanceof Error ? err.message : t('mcp.setup.testFailed'));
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

          {mode === 'add' && isAdmin ? (
            <div className="space-y-1.5">
              <Label htmlFor="mcp-scope" className={FIELD_LABEL}>
                {t('settings.mcp.scope')}
              </Label>
              <div className="relative">
                <select
                  id="mcp-scope"
                  value={scope}
                  onChange={(event) => setScope(event.target.value as 'global' | 'user')}
                  disabled={busy}
                  className={cn(FIELD_INPUT, 'w-full cursor-pointer appearance-none pr-8')}
                >
                  <option value="global">{t('settings.mcp.scopeGlobal')}</option>
                  <option value="user">{t('settings.mcp.scopeUser')}</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              </div>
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
            <Label htmlFor="mcp-transport" className={FIELD_LABEL}>
              {t('settings.mcp.transport')}
            </Label>
            <div className="relative">
              <select
                id="mcp-transport"
                value={transport}
                onChange={(event) => setTransport(event.target.value as 'stdio' | 'http')}
                disabled={busy}
                className={cn(FIELD_INPUT, 'w-full cursor-pointer appearance-none pr-8')}
              >
                <option value="stdio">{t('settings.mcp.transportStdio')}</option>
                <option value="http">{t('settings.mcp.transportHttp')}</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            </div>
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
                <textarea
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
                  <textarea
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
                  <textarea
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

          <div className="flex items-center justify-between border-t pt-3">
            <span className="text-xs text-[#61666B] dark:text-muted-foreground">
              {t('settings.mcp.enabled')}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={t('settings.mcp.enabled')}
              disabled={busy}
              onClick={() => setEnabled((value) => !value)}
              className={cn(
                'relative h-5 w-9 cursor-pointer rounded-full transition-colors disabled:opacity-60',
                enabled ? 'bg-foreground' : 'bg-muted',
              )}
            >
              <span
                className={cn(
                  'absolute left-0.5 top-0.5 size-4 rounded-full bg-background shadow transition-transform',
                  enabled && 'translate-x-4',
                )}
              />
            </button>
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
    </Dialog>
  );
}