'use client';

import { useState, type ReactElement } from 'react';
import Link from 'next/link';
import type { McpTeamServerView } from '@oteam/shared';
import { Check, Loader2, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { notifyMcpUpdated } from '@/lib/mcp-events';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { errorMessage } from '@/components/skills/skills-format';
import { InstallerAvatars } from '@/components/skills/installer-avatars';
import { McpAvatar } from './mcp-icon';
import { mineMcpPath, teamMcpPath } from './mcp-route';

export interface McpTeamCardProps {
  item: McpTeamServerView;
  /** Admins manage the shared server directly; others add a private copy. */
  canManage: boolean;
  onAdded?: (serverId: string) => void;
}

/** One admin-shared global MCP server in the "Team MCP" tab. */
export function McpTeamCard({ item, canManage, onAdded }: McpTeamCardProps): ReactElement {
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const [addedId, setAddedId] = useState<string | null>(item.myServerId);
  const [error, setError] = useState('');
  const teamEnabled = item.enabled && item.enabledFor === null;

  async function add(): Promise<void> {
    if (adding) return;
    setAdding(true);
    setError('');
    try {
      const row = await api.installMcpTeam(item.id);
      setAddedId(row.id);
      onAdded?.(row.id);
      notifyMcpUpdated();
    } catch (err) {
      setError(errorMessage(err, t('mcp.installFailed')));
    } finally {
      setAdding(false);
    }
  }

  return (
    <article className="group/card flex min-h-[150px] flex-col rounded-2xl border bg-card p-4 transition-colors hover:border-foreground/20">
      <div className="flex flex-1 items-start gap-3">
        <McpAvatar name={item.name} seed={item.id} avatarUrl={item.avatarUrl} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <Link href={teamMcpPath(item.id)} className="min-w-0 flex-1">
              <h2 className="truncate text-sm font-medium group-hover/card:underline">
                {item.name}
              </h2>
            </Link>
            <span className="inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] leading-none text-muted-foreground">
              {item.transport === 'stdio'
                ? t('settings.mcp.transportStdio')
                : t('settings.mcp.transportHttp')}
            </span>
            <span
              className={cn(
                'mt-1 size-2 shrink-0 rounded-full',
                item.verified ? 'bg-green-500' : 'bg-muted-foreground/40',
              )}
              title={item.verified ? t('settings.mcp.verified') : t('settings.mcp.unverified')}
            />
          </div>
          <Link href={teamMcpPath(item.id)} className="block min-w-0">
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {item.description || t('settings.mcp.descriptionPlaceholder')}
            </p>
          </Link>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {teamEnabled ? (
            <span className="min-w-0 truncate text-[11px] leading-none text-muted-foreground">
              {t('settings.mcp.enabledTeam')}
            </span>
          ) : (
            <>
              <InstallerAvatars installers={item.installers} max={4} />
              <span className="min-w-0 truncate text-[11px] leading-none text-muted-foreground">
                {t('mcp.team.enabledBy', { count: item.installCount })}
              </span>
            </>
          )}
        </div>
        {addedId !== null ? (
          <Link
            href={mineMcpPath(addedId)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] leading-none text-muted-foreground transition-colors hover:text-foreground"
          >
            <Check className="size-3.5" />
            {t('mcp.market.installed')}
          </Link>
        ) : canManage ? (
          <Link
            href={teamMcpPath(item.id)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[11px] leading-none text-muted-foreground transition-colors hover:bg-[#0F1115] hover:text-white group-hover/card:bg-[#0F1115] group-hover/card:text-white dark:group-hover/card:bg-[#F9FAFB] dark:group-hover/card:text-[#0F1115]"
          >
            {t('mcp.team.manage')}
          </Link>
        ) : teamEnabled ? null : (
          <button
            type="button"
            onClick={() => void add()}
            disabled={adding}
            className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 text-[11px] leading-none text-muted-foreground transition-colors hover:bg-[#0F1115] hover:text-white disabled:cursor-default disabled:opacity-60 group-hover/card:bg-[#0F1115] group-hover/card:text-white dark:group-hover/card:bg-[#F9FAFB] dark:group-hover/card:text-[#0F1115]"
          >
            {adding ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="size-3.5" aria-hidden="true" />
            )}
            {adding ? t('mcp.team.adding') : t('mcp.team.addToMine')}
          </button>
        )}
      </div>
      {error !== '' ? <p className="mt-2 text-xs text-destructive">{error}</p> : null}
    </article>
  );
}