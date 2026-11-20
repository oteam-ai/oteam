'use client';

import { useEffect, useState, type ReactElement } from 'react';
import Link from 'next/link';
import type { MarketSkillSummary, Skill } from '@oteam/shared';
import { Check, Download, Loader2 } from 'lucide-react';
import { api } from '@/lib/api';
import { notifySkillsUpdated } from '@/lib/skill-events';
import { useI18n } from '@/i18n';
import { SkillLetterIcon } from './skill-letter-icon';
import { mineSkillPath } from './skills-route';
import { errorMessage, formatInstallCount } from './skills-format';

export interface MarketSkillCardProps {
  item: MarketSkillSummary;
  /** Called after a successful install so the list can update its local copy. */
  onInstalled?: (skill: Skill) => void;
}

function detailHref(item: MarketSkillSummary): string {
  const ref = item.ref
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `/skills/${item.source}/${ref}`;
}

/**
 * One remote-market skill card in the "Skill market" tab.
 *
 * The bottom-right corner shows the download counter (icon only when the count
 * is zero). Hovering the card turns that corner into a black "install" button.
 */
export function MarketSkillCard({
  item,
  onInstalled,
}: MarketSkillCardProps): ReactElement {
  const { t } = useI18n();
  const [installedId, setInstalledId] = useState<string | null>(item.localSkillId);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState('');
  const [iconFailed, setIconFailed] = useState(false);

  useEffect(() => {
    setInstalledId(item.localSkillId);
  }, [item.localSkillId]);

  useEffect(() => {
    setIconFailed(false);
  }, [item.iconUrl]);

  const downloadCount = item.downloads ?? item.installs;
  // Zero downloads are hidden; only the download glyph is shown in that case.
  const downloadLabel =
    downloadCount !== null && downloadCount > 0
      ? formatInstallCount(downloadCount)
      : null;

  async function install(): Promise<void> {
    if (installing) return;
    setInstalling(true);
    setError('');
    try {
      const skill = await api.installMarketSkill(item.source, item.ref);
      setInstalledId(skill.id);
      onInstalled?.(skill);
      notifySkillsUpdated();
    } catch (err) {
      setError(errorMessage(err, t('skills.installFailed')));
    } finally {
      setInstalling(false);
    }
  }

  return (
    <article className="group/card flex min-h-[150px] flex-col rounded-2xl border bg-card p-4 transition-colors hover:border-foreground/20">
      <div className="flex flex-1 items-start gap-3">
        {item.iconUrl && !iconFailed ? (
          // eslint-disable-next-line @next/next/no-img-element -- remote icon
          <img
            src={item.iconUrl}
            alt=""
            className="size-9 shrink-0 rounded-lg border object-contain"
            onError={() => setIconFailed(true)}
          />
        ) : (
          <SkillLetterIcon name={item.name} seed={item.ref || item.name} />
        )}
        <div className="min-w-0 flex-1">
          <Link href={detailHref(item)} className="group block min-w-0">
            <h2 className="truncate text-sm font-medium group-hover:underline">
              {item.name}
            </h2>
          </Link>
          <Link href={detailHref(item)} className="block min-w-0">
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {item.description}
            </p>
          </Link>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-end">
        {installedId !== null ? (
          <Link
            href={mineSkillPath(installedId)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] leading-none text-muted-foreground transition-colors hover:text-foreground"
          >
            <Check className="size-3.5" />
            {t('skills.installed')}
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => void install()}
            disabled={installing}
            aria-label={t('skills.install')}
            title={t('skills.install')}
            className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 text-[11px] leading-none text-muted-foreground transition-colors hover:bg-[#0F1115] hover:text-white disabled:cursor-default disabled:opacity-60 group-hover/card:bg-[#0F1115] group-hover/card:text-white dark:group-hover/card:bg-[#F9FAFB] dark:group-hover/card:text-[#0F1115]"
          >
            {installing ? (
              <>
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                {t('skills.installing')}
              </>
            ) : (
              <>
                <span className="flex items-center gap-1 group-hover/card:hidden">
                  <Download className="size-3.5" aria-hidden="true" />
                  {downloadLabel !== null ? downloadLabel : null}
                </span>
                <span className="hidden items-center gap-1 group-hover/card:flex">
                  <Download className="size-3.5" aria-hidden="true" />
                  {t('skills.install')}
                </span>
              </>
            )}
          </button>
        )}
      </div>

      {error !== '' ? (
        <p className="mt-2 text-xs text-destructive">{error}</p>
      ) : null}
    </article>
  );
}
