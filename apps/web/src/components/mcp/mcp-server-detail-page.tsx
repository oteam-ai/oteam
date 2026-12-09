'use client';

import { useCallback, useEffect, useState, type ReactElement } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { McpServerView, User } from '@oteam/shared';
import { Check, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';
import { notifyMcpUpdated } from '@/lib/mcp-events';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { SkillsPageHeader } from '@/components/skills/skills-page-header';
import { McpAvatar } from './mcp-icon';
import { mcpListPath, mineMcpPath } from './mcp-route';
import { McpSetupDialog } from './mcp-setup-dialog';
import { McpToolsDialog } from './mcp-tools-dialog';

export interface McpServerDetailPageProps {
  serverId: string;
  me: User;
  listHref?: string;
  onDeleted?: () => void;
}

function ConnectionRow({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <div className="flex items-start gap-3 py-1.5">
      <span className="w-24 shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-xs">{value}</span>
    </div>
  );
}

/** /mcp/me/[id] — detail and management of one MCP server (private or shared). */
export function McpServerDetailPage({
  serverId,
  me,
  listHref,
  onDeleted,
}: McpServerDetailPageProps): ReactElement {
  const router = useRouter();
  const { t } = useI18n();
  const [ready, setReady] = useState(false);
  const [server, setServer] = useState<McpServerView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nonce, setNonce] = useState(0);
  const [editOpen, setEditOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  /** The viewer's private copy of a global server, if any. */
  const [myCopyId, setMyCopyId] = useState<string | null>(null);
  /** Popup explaining why enabling is unavailable. */
  const [enableBlock, setEnableBlock] = useState<'verify' | 'tool' | 'team' | null>(null);

  const canManage = server !== null && (me.isAdmin || server.ownerId === me.id);
  const teamEnabled =
    server !== null && server.scope === 'global' && server.enabled && server.enabledFor === null;
  const enabledToolCount =
    server === null
      ? 0
      : server.toolsCache.filter((tool) => server.toolPolicy[tool.name]?.enabled !== false).length;
  /** Enabling requires a verified connection that keeps at least one tool. */
  const canEnable = server !== null && server.verified && enabledToolCount > 0;
  const enableOn = server !== null && canEnable && server.enabled;
  /** Current segmented value (user-scope "on" means private to the owner). */
  const enableMode: 'off' | 'private' | 'team' =
    server === null || !server.enabled
      ? 'off'
      : server.scope === 'global' && server.enabledFor === null
        ? 'team'
        : 'private';
  const teamOptionAllowed = server !== null && server.scope === 'global' && me.isAdmin;
  /** Non-admin creators cannot change an admin's whole-team enable. */
  const teamLockedForViewer =
    server !== null &&
    !me.isAdmin &&
    server.scope === 'global' &&
    server.enabled &&
    server.enabledFor === null;

  useEffect(() => {
    if (!getToken()) {
      router.replace('/login');
      return;
    }
    setReady(true);
  }, [router]);

  useEffect(() => {
    if (server !== null) document.title = `${server.name} - oteam`;
  }, [server]);

  const load = useCallback((): (() => void) => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .mcpServer(serverId)
      .then(async (row) => {
        if (cancelled) return;
        setServer(row);
        if (row.scope !== 'global') {
          setMyCopyId(null);
          return;
        }
        const mine = await api.mcpMine().catch(() => []);
        if (!cancelled) {
          setMyCopyId(mine.find((entry) => entry.name === row.name)?.id ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setServer(null);
          setError(t('mcp.detail.loadFailed'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [serverId, t]);

  useEffect(() => {
    if (!ready) return;
    return load();
  }, [ready, load, nonce]);

  async function setEnableMode(mode: 'off' | 'private' | 'team'): Promise<void> {
    if (server === null) return;
    if (teamLockedForViewer) {
      setEnableBlock('team');
      return;
    }
    if (mode !== 'off' && !server.verified) {
      setEnableBlock('verify');
      return;
    }
    if (mode !== 'off' && enabledToolCount === 0) {
      setEnableBlock('tool');
      return;
    }
    setEnableBlock(null);
    try {
      const updated = await api.updateMcpServer(server.id, {
        enabled: mode !== 'off',
        privateEnable: mode === 'private',
      });
      setServer(updated);
      notifyMcpUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.updateFailed'));
    }
  }

  async function toggleEnabled(): Promise<void> {
    if (server === null) return;
    if (teamLockedForViewer) {
      setEnableBlock('team');
      return;
    }
    if (!server.verified) {
      setEnableBlock('verify');
      return;
    }
    if (enabledToolCount === 0) {
      setEnableBlock('tool');
      return;
    }
    setEnableBlock(null);
    try {
      const updated = await api.updateMcpServer(server.id, { enabled: !server.enabled });
      setServer(updated);
      notifyMcpUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.updateFailed'));
    }
  }

  async function remove(): Promise<void> {
    if (server === null) return;
    try {
      await api.deleteMcpServer(server.id);
      notifyMcpUpdated();
      setDeleteOpen(false);
      if (onDeleted) onDeleted();
      else router.push(mcpListPath({ tab: 'mine' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.updateFailed'));
      setDeleteOpen(false);
    }
  }

  async function addToMine(): Promise<void> {
    if (server === null || adding) return;
    setAdding(true);
    setAddError('');
    try {
      const row = await api.installMcpTeam(server.id);
      notifyMcpUpdated();
      router.push(`/mcp/me/${encodeURIComponent(row.id)}`);
    } catch (err) {
      setAddError(err instanceof Error ? err.message : t('mcp.installFailed'));
    } finally {
      setAdding(false);
    }
  }

  const envKeys = server ? Object.keys(server.env) : [];
  const headerKeys = server ? Object.keys(server.headers) : [];

  return (
    <div className="min-h-dvh bg-background">
      <SkillsPageHeader
        right={null}
        backHref={listHref ?? mcpListPath({ tab: server?.scope === 'global' ? 'team' : 'mine' })}
        backLabel={t('mcp.page.backToList')}
      />
      <main className="mx-auto w-full max-w-3xl px-4 pb-16 pt-5 sm:px-6 sm:pt-6">
        {!ready || loading ? (
          <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('skills.loading')}
          </div>
        ) : error !== '' || server === null ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-16 text-center">
            <p className="text-sm text-destructive">
              {error === '' ? t('mcp.detail.notFound') : error}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => setNonce((v) => v + 1)}>
              {t('mcp.retry')}
            </Button>
          </div>
        ) : (
          <div className="space-y-5">
            <section className="flex items-start gap-4 rounded-2xl border bg-card p-5">
              <McpAvatar name={server.name} seed={server.id} avatarUrl={server.avatarUrl} className="size-12 text-base" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="min-w-0 truncate text-lg font-semibold">{server.name}</h1>
                  <span className="rounded-md border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    {server.scope === 'global'
                      ? t('settings.mcp.globalBadge')
                      : t('settings.mcp.mineBadge')}
                  </span>
                  <span className="rounded-md border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    {server.transport === 'stdio'
                      ? t('settings.mcp.transportStdio')
                      : t('settings.mcp.transportHttp')}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                    <span
                      className={cn(
                        'size-2 rounded-full',
                        server.verified ? 'bg-green-500' : 'bg-muted-foreground/40',
                      )}
                    />
                    {server.verified ? t('settings.mcp.verified') : t('settings.mcp.unverified')}
                  </span>
                </div>
                {server.description ? (
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    {server.description}
                  </p>
                ) : null}
              </div>
              {canManage ? (
                me.isAdmin || teamLockedForViewer ? (
                  <div
                    role="radiogroup"
                    aria-label={t('settings.mcp.enabled')}
                    className="mt-1 inline-flex shrink-0 items-center rounded-lg border-input [border-width:0.5px] p-0.5"
                  >
                    {(['off', 'private', 'team'] as const).map((mode) => {
                      const locked =
                        teamLockedForViewer || (mode === 'team' && !teamOptionAllowed);
                      const active = enableMode === mode;
                      const label =
                        mode === 'off'
                          ? t('settings.mcp.enableOff')
                          : mode === 'private'
                            ? t('settings.mcp.enablePrivate')
                            : t('settings.mcp.enabledTeam');
                      return (
                        <button
                          key={mode}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          aria-disabled={locked}
                          title={
                            teamLockedForViewer
                              ? t('mcp.detail.teamLocked')
                              : locked || mode === 'off'
                                ? undefined
                                : !server.verified
                                  ? t('mcp.detail.testFirst')
                                  : enabledToolCount === 0
                                    ? t('mcp.detail.needTool')
                                    : undefined
                          }
                          onClick={() => {
                            if (teamLockedForViewer) {
                              setEnableBlock('team');
                              return;
                            }
                            if (!locked) void setEnableMode(mode);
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
                          {label}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enableOn}
                    aria-label={t('settings.mcp.enabled')}
                    aria-disabled={!canEnable}
                    title={
                      !server.verified
                        ? t('mcp.detail.testFirst')
                        : !canEnable
                          ? t('mcp.detail.needTool')
                          : undefined
                    }
                    onClick={() => void toggleEnabled()}
                    className={cn(
                      'relative mt-1 h-5 w-9 shrink-0 rounded-full transition-colors',
                      !canEnable
                        ? 'cursor-not-allowed bg-muted opacity-60'
                        : enableOn
                          ? 'cursor-pointer bg-foreground'
                          : 'cursor-pointer bg-muted',
                    )}
                  >
                    <span
                      className={cn(
                        'absolute left-0.5 top-0.5 size-4 rounded-full bg-background shadow transition-transform',
                        enableOn && 'translate-x-4',
                      )}
                    />
                  </button>
                )
              ) : null}
            </section>

            <section className="rounded-2xl border bg-card p-5">
              <h2 className="text-sm font-normal">{t('mcp.detail.connection')}</h2>
              <div className="mt-2 divide-y divide-border/60">
                {server.transport === 'stdio' ? (
                  <>
                    <ConnectionRow label={t('settings.mcp.command')} value={server.command} />
                    {server.args.length > 0 ? (
                      <ConnectionRow label={t('settings.mcp.args')} value={server.args.join('\n')} />
                    ) : null}
                    {envKeys.length > 0 ? (
                      <ConnectionRow
                        label={t('settings.mcp.env')}
                        value={server.hasSecrets ? t('mcp.detail.secretHidden') : envKeys.join('\n')}
                      />
                    ) : null}
                  </>
                ) : (
                  <>
                    <ConnectionRow label={t('settings.mcp.url')} value={server.url} />
                    {headerKeys.length > 0 ? (
                      <ConnectionRow
                        label={t('settings.mcp.headers')}
                        value={server.hasSecrets ? t('mcp.detail.secretHidden') : headerKeys.join('\n')}
                      />
                    ) : null}
                  </>
                )}
              </div>
            </section>

            <section className="rounded-2xl border bg-card p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-normal">
                  {t('mcp.detail.tools')}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {t('settings.mcp.toolCount', { n: server.toolsCache.length })}
                  </span>
                </h2>
                {canManage ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setToolsOpen(true)}
                  >
                    {t('settings.mcp.test')}
                  </Button>
                ) : null}
              </div>
              {server.toolsCache.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">{t('settings.mcp.noTools')}</p>
              ) : (
                <div className="mt-3 space-y-1">
                  {server.toolsCache.map((tool) => {
                    const off = server.toolPolicy[tool.name]?.enabled === false;
                    return (
                      <div
                        key={tool.name}
                        className={cn(
                          'flex items-start gap-2 rounded-lg px-2 py-1.5',
                          off && 'opacity-50',
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-mono text-xs">{tool.name}</span>
                          {tool.description ? (
                            <span className="block truncate text-xs text-muted-foreground">
                              {tool.description}
                            </span>
                          ) : null}
                        </span>
                        {off ? (
                          <span className="shrink-0 text-[10px] text-muted-foreground">
                            {t('mcp.detail.toolDisabled')}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {error !== '' ? <p className="text-sm text-destructive">{error}</p> : null}
            {addError !== '' ? <p className="text-sm text-destructive">{addError}</p> : null}

            <div className="flex flex-wrap items-center gap-3">
              {canManage ? (
                <>
                  <Button type="button" variant="outline" onClick={() => setEditOpen(true)}>
                    <Pencil className="size-4" />
                    {t('settings.mcp.edit')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => setDeleteOpen(true)}
                  >
                    <Trash2 className="size-4" />
                    {t('settings.mcp.delete')}
                  </Button>
                </>
              ) : server.scope === 'global' ? (
                teamEnabled ? null : myCopyId !== null ? (
                  <Link
                    href={mineMcpPath(myCopyId)}
                    className={cn(buttonVariants({ variant: 'outline' }), 'inline-flex items-center gap-2')}
                  >
                    <Check className="size-4" />
                    {t('mcp.market.installed')}
                  </Link>
                ) : (
                  <Button type="button" variant="outline" disabled={adding} onClick={() => void addToMine()}>
                    {adding ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                    {adding ? t('mcp.team.adding') : t('mcp.team.addToMine')}
                  </Button>
                )
              ) : (
                <span className="text-sm text-muted-foreground">{t('settings.mcp.readOnly')}</span>
              )}
            </div>
          </div>
        )}
      </main>

      {editOpen && server !== null ? (
        <McpSetupDialog
          mode="edit"
          isAdmin={me.isAdmin}
          server={server}
          onClose={() => setEditOpen(false)}
          onSaved={(row) => {
            setServer(row);
            setEditOpen(false);
          }}
        />
      ) : null}

      {toolsOpen && server !== null ? (
        <McpToolsDialog
          server={server}
          onClose={() => setToolsOpen(false)}
          onUpdated={(row) => setServer(row)}
        />
      ) : null}

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-[520px] gap-5 rounded-2xl p-6">
          <DialogHeader className="space-y-3">
            <DialogTitle className="text-lg font-normal">
              {t('settings.mcp.deleteTitle', { name: server?.name ?? '' })}
            </DialogTitle>
            <DialogDescription className="text-sm">
              {t('settings.mcp.deleteHint', { name: server?.name ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              className="h-10 rounded-xl px-5 text-sm font-normal"
              onClick={() => setDeleteOpen(false)}
            >
              {t('settings.cancel')}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-10 rounded-xl border-destructive/40 px-5 text-sm font-normal text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => void remove()}
            >
              {t('settings.mcp.deleteConfirm', { name: server?.name ?? '' })}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={enableBlock !== null}
        onOpenChange={(open) => {
          if (!open) setEnableBlock(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('mcp.detail.blockedTitle')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {enableBlock === 'team'
                ? t('mcp.detail.teamLocked')
                : enableBlock === 'tool'
                  ? t('mcp.detail.needTool')
                  : t('mcp.detail.testFirst')}
            </p>
            <div className="flex justify-end">
              <Button type="button" onClick={() => setEnableBlock(null)}>
                {t('mcp.detail.gotIt')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}