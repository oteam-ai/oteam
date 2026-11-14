'use client';

import { useEffect, useState, type ReactElement } from 'react';
import Link from 'next/link';
import type { Skill, TeamSkillSummary } from '@oteam/shared';
import { Check, Download, Loader2 } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { InstallerAvatars } from './installer-avatars';
import { SkillLetterIcon } from './skill-letter-icon';
import { SkillSourceBadge } from './skill-source-badge';
import { errorMessage } from './skills-format';

export interface TeamSkillCardProps {
  item: TeamSkillSummary;
  /** Called after a successful install so the list can update its local copy. */
  onInstalled?: (skill: Skill) => void;
}

function detailHref(item: TeamSkillSummary): string {
  return `/skills/team/detail?key=${encodeURIComponent(item.key)}`;
}

/** One skill shared by colleagues in the "Team skills" tab. */
export function TeamSkillCard({
  item,
  onInstalled,
}: TeamSkillCardProps): ReactElement {
  const { t } = useI18n();
  const [mySkillId, setMySkillId] = useState<string | null>(item.mySkillId);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setMySkillId(item.mySkillId);
  }, [item.mySkillId]);

  async function install(): Promise<void> {
    if (installing) return;
    setInstalling(true);
    setError('');
    try {
      const skill = await api.installTeamSkill(item.key);
      setMySkillId(skill.id);
      onInstalled?.(skill);
    } catch (err) {
      setError(errorMessage(err, t('skills.installFailed')));
    } finally {
      setInstalling(false);
    }
  }

  return (
    <article className="flex min-h-[170px] flex-col rounded-2xl border bg-card p-4 transition-colors hover:border-foreground/20">
      <Link href={detailHref(item)} className="group min-w-0 flex-1">
        <div className="flex items-start gap-3">
          <SkillLetterIcon name={item.name} seed={item.key} />
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-2">
              <h2 className="min-w-0 flex-1 truncate text-sm font-medium group-hover:underline">
                {item.name}
              </h2>
              <SkillSourceBadge source={item.source} />
            </div>
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {item.description}
            </p>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <InstallerAvatars installers={item.installers} max={4} />
          <span className="min-w-0 truncate text-[11px] text-muted-foreground">
            {t('skills.team.installedBy', { count: item.installCount })}
          </span>
        </div>
      </Link>

      {error !== '' ? (
        <p className="mt-2 text-xs text-destructive">{error}</p>
      ) : null}

      <div className="mt-3 flex items-center justify-end gap-2 border-t pt-3">
        {mySkillId !== null ? (
          <Link
            href={`/skills/mine/${encodeURIComponent(mySkillId)}`}
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'gap-1.5')}
          >
            <Check className="size-3.5" />
            {t('skills.installed')}
          </Link>
        ) : (
          <Button
            type="button"
            size="sm"
            disabled={installing}
            onClick={() => void install()}
          >
            {installing ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Download className="size-3.5" />
            )}
            {installing ? t('skills.installing') : t('skills.install')}
          </Button>
        )}
      </div>
    </article>
  );
}
