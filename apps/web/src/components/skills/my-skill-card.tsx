'use client';

import type { ReactElement } from 'react';
import Link from 'next/link';
import type { SkillSummary } from '@oteam/shared';
import { useI18n } from '@/i18n';
import { SkillIcon } from './skill-letter-icon';
import { mineSkillPath } from './skills-route';
import { SkillSourceBadge } from './skill-source-badge';

/** One installed skill in the "My skills" tab. */
export function MySkillCard({ item }: { item: SkillSummary }): ReactElement {
  const { t } = useI18n();

  return (
    <Link
      href={mineSkillPath(item.id)}
      className="flex min-h-[150px] flex-col rounded-2xl border bg-card p-4 transition-colors hover:border-foreground/20"
    >
      <div className="flex items-start gap-3">
        <SkillIcon name={item.name} seed={item.id} iconUrl={item.iconUrl} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{item.name}</h2>
            {item.visibility === 'team' ? (
              <span className="inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] leading-none text-muted-foreground">
                {t('skills.teamBadge')}
              </span>
            ) : null}
            <SkillSourceBadge source={item.source} />
          </div>
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {item.description}
          </p>
        </div>
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-3 text-[11px] text-muted-foreground">
        <span>v{item.version}</span>
        {item.tags.slice(0, 3).map((tag) => (
          <span key={tag} className="rounded-md bg-muted px-1.5 py-0.5">
            {tag}
          </span>
        ))}
      </div>
    </Link>
  );
}
