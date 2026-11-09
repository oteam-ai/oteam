'use client';

import type { ReactElement } from 'react';
import type { MarketSource, SkillSource } from '@oteam/shared';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { skillSourceLabel } from './skills-format';

/** Small neutral chip naming where a skill comes from. */
export function SkillSourceBadge({
  source,
  className,
}: {
  source: SkillSource | MarketSource;
  className?: string;
}): ReactElement {
  const { t } = useI18n();
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] leading-none text-muted-foreground',
        className,
      )}
    >
      {skillSourceLabel(t, source)}
    </span>
  );
}
