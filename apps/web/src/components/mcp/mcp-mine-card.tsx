'use client';

import type { ReactElement } from 'react';
import Link from 'next/link';
import type { McpServerView } from '@oteam/shared';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { McpAvatar } from './mcp-icon';
import { mineMcpPath } from './mcp-route';

/** One private MCP server in the "My MCP" tab; opens its detail page. */
export function McpMineCard({ item }: { item: McpServerView }): ReactElement {
  const { t } = useI18n();
  return (
    <Link
      href={mineMcpPath(item.id)}
      className="flex min-h-[150px] flex-col rounded-2xl border bg-card p-4 transition-colors hover:border-foreground/20"
    >
      <div className="flex items-start gap-3">
        <McpAvatar name={item.name} seed={item.id} avatarUrl={item.avatarUrl} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{item.name}</h2>
            <span
              className={cn(
                'mt-1 size-2 shrink-0 rounded-full',
                item.verified ? 'bg-green-500' : 'bg-muted-foreground/40',
              )}
              title={item.verified ? t('settings.mcp.verified') : t('settings.mcp.unverified')}
            />
          </div>
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {item.description || t('settings.mcp.descriptionPlaceholder')}
          </p>
        </div>
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-3 text-[11px] text-muted-foreground">
        <span className="rounded-md border px-1.5 py-0.5">
          {item.transport === 'stdio'
            ? t('settings.mcp.transportStdio')
            : t('settings.mcp.transportHttp')}
        </span>
        <span className="rounded-md bg-muted px-1.5 py-0.5">
          {t('settings.mcp.toolCount', { n: item.toolsCache.length })}
        </span>
        <span className={cn('ml-auto', item.enabled ? 'text-foreground' : 'text-muted-foreground')}>
          {item.enabled ? t('mcp.mine.enabled') : t('mcp.mine.disabled')}
        </span>
      </div>
    </Link>
  );
}