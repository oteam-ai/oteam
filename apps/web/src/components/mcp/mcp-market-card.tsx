'use client';

import type { ReactElement } from 'react';
import Link from 'next/link';
import type { McpMarketEntry } from '@oteam/shared';
import { Check, Settings2, Star } from 'lucide-react';
import { useI18n } from '@/i18n';
import { formatInstallCount } from '@/components/skills/skills-format';
import { McpAvatar } from './mcp-icon';
import { mineMcpPath } from './mcp-route';

export interface McpMarketCardProps {
  item: McpMarketEntry;
  /** Open the quick-setup dialog pre-filled from this market entry. */
  onSetup: (item: McpMarketEntry) => void;
}

/**
 * One popular MCP server in the "MCP market" tab. Clicking the card opens a
 * quick-setup dialog pre-filled with its connection template; the corner shows
 * its popularity, or an "added" link once the user has installed it.
 */
export function McpMarketCard({ item, onSetup }: McpMarketCardProps): ReactElement {
  const { t } = useI18n();
  const stars = formatInstallCount(item.stars);

  return (
    <article className="group/card flex min-h-[150px] flex-col rounded-2xl border bg-card p-4 transition-colors hover:border-foreground/20">
      <button
        type="button"
        onClick={() => onSetup(item)}
        className="flex flex-1 cursor-pointer items-start gap-3 text-left"
      >
        <McpAvatar name={item.name} seed={item.id} avatarUrl={item.avatarUrl} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium group-hover/card:underline">
            {item.name}
          </h2>
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {item.description}
          </p>
        </div>
      </button>

      <div className="mt-3 flex items-center justify-between">
        <span className="inline-flex items-center gap-1 text-[11px] leading-none text-muted-foreground">
          <Star className="size-3.5" aria-hidden="true" />
          {stars}
        </span>
        {item.myServerId !== null ? (
          <Link
            href={mineMcpPath(item.myServerId)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] leading-none text-muted-foreground transition-colors hover:text-foreground"
          >
            <Check className="size-3.5" />
            {t('mcp.market.installed')}
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => onSetup(item)}
            className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 text-[11px] leading-none text-muted-foreground transition-colors hover:bg-[#0F1115] hover:text-white group-hover/card:bg-[#0F1115] group-hover/card:text-white dark:group-hover/card:bg-[#F9FAFB] dark:group-hover/card:text-[#0F1115]"
          >
            <Settings2 className="size-3.5" aria-hidden="true" />
            {t('mcp.market.setup')}
          </button>
        )}
      </div>
    </article>
  );
}