'use client';

import { useCallback, useEffect, useState, type ReactElement } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { TeamSkillDetail } from '@oteam/shared';
import { Check, Download, Loader2, ShieldAlert, Users } from 'lucide-react';
import { Markdown } from '@/components/chat/markdown';
import { Button, buttonVariants } from '@/components/ui/button';
import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { InstallerAvatars } from './installer-avatars';
import { SkillSourceBadge } from './skill-source-badge';
import { skillsListPath } from './skills-route';
import { SkillsPageHeader } from './skills-page-header';
import { errorMessage } from './skills-format';

export interface TeamSkillDetailPageProps {
  teamKey: string | null;
  /** List URL the user came from, including search. */
  listHref?: string;
}

/** /skills/team/detail?key= — a skill shared by team colleagues. */
export function TeamSkillDetailPage({
  teamKey,
  listHref,
}: TeamSkillDetailPageProps): ReactElement {
  const router = useRouter();
  const { t } = useI18n();
  const [ready, setReady] = useState(false);
  const [detail, setDetail] = useState<TeamSkillDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nonce, setNonce] = useState(0);
  const [mySkillId, setMySkillId] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState('');
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/login');
      return;
    }
    setReady(true);
  }, [router]);

  useEffect(() => {
    if (detail !== null) document.title = `${detail.name} - oteam`;
  }, [detail]);

  const load = useCallback((): (() => void) => {
    if (teamKey === null) {
      setLoading(false);
      setError('');
      return () => {};
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .teamSkill(teamKey)
      .then((result) => {
        if (cancelled) return;
        setDetail(result);
        setMySkillId(result.mySkillId);
      })
      .catch(() => {
        if (!cancelled) setError(t('skills.page.loadFailed'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [teamKey, t]);

  useEffect(() => {
    if (!ready) return;
    const cleanup = load();
    return cleanup;
  }, [ready, load, nonce]);

  async function install(): Promise<void> {
    if (teamKey === null || installing) return;
    setInstalling(true);
    setInstallError('');
    try {
      const skill = await api.installTeamSkill(teamKey);
      setMySkillId(skill.id);
      setInstalled(true);
    } catch (err) {
      setInstallError(errorMessage(err, t('skills.installFailed')));
    } finally {
      setInstalling(false);
    }
  }

  const invalidLink = teamKey === null;
  const backHref = listHref ?? skillsListPath({ tab: 'team' });

  return (
    <div className="min-h-dvh bg-background">
      <SkillsPageHeader
        right={null}
        backHref={backHref}
        backLabel={t('skills.page.backToList')}
      />
      <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-5 sm:px-6 sm:pt-6">
        {!ready || loading ? (
          <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('skills.loading')}
          </div>
        ) : invalidLink ? (
          <div className="rounded-2xl border border-dashed px-6 py-16 text-center">
            <p className="text-sm text-muted-foreground">
              {t('skills.page.invalidLink')}
            </p>
            <Link
              href={backHref}
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mt-4')}
            >
              {t('skills.page.backToList')}
            </Link>
          </div>
        ) : error !== '' ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-16 text-center">
            <p className="text-sm text-destructive">{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setNonce((value) => value + 1)}
            >
              {t('skills.retry')}
            </Button>
          </div>
        ) : detail !== null ? (
          <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-10">
            <div className="min-w-0 lg:col-start-1 lg:row-start-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-semibold sm:text-2xl">{detail.name}</h1>
                <SkillSourceBadge source={detail.source} />
              </div>
            </div>

            {/* 概述 → 技能提示 → 标签，安装模块与概述顶部齐平。 */}
            <div className="min-w-0 lg:col-start-1 lg:row-start-2">
              <p className="text-sm leading-relaxed text-muted-foreground">
                {detail.description}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Users className="size-3.5" aria-hidden="true" />
                <InstallerAvatars installers={detail.installers} max={5} />
                <span>
                  {t('skills.team.installedBy', { count: detail.installCount })}
                </span>
              </div>
              {detail.tags.length > 0 ? (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {detail.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                <span>{t('skills.warning')}</span>
              </div>
            </div>

            <aside className="flex flex-col gap-4 lg:col-start-2 lg:row-start-2 lg:self-start">
              <section className="rounded-2xl border bg-card p-5">
                {mySkillId !== null ? (
                  <Link
                    href={`/skills/mine/${encodeURIComponent(mySkillId)}`}
                    className={cn(buttonVariants({ size: 'sm' }), 'w-full justify-center gap-1.5')}
                  >
                    <Check className="size-3.5" />
                    {t('skills.installed')}
                  </Link>
                ) : (
                  <Button
                    type="button"
                    className="w-full justify-center gap-2"
                    disabled={installing}
                    onClick={() => void install()}
                  >
                    {installing ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Download className="size-4" />
                    )}
                    {installing ? t('skills.installing') : t('skills.install')}
                  </Button>
                )}
                {installed ? (
                  <p className="mt-2 text-center text-[11px] text-green-600 dark:text-green-400">
                    {t('skills.installSuccess')}
                  </p>
                ) : null}
                {installError !== '' ? (
                  <p className="mt-2 text-center text-[11px] text-destructive">
                    {installError}
                  </p>
                ) : null}
              </section>
            </aside>

            <div className="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-start-3">
              <section>
                <h2 className="mb-2 text-sm font-medium">{t('skills.content')}</h2>
                <div className="rounded-2xl border bg-card p-5">
                  <Markdown content={detail.instructions} className="text-sm [&>*:first-child]:mt-0" />
                </div>
              </section>

              <section>
                <h2 className="mb-2 flex items-center gap-2 text-sm font-medium">
                  <Users className="size-4" aria-hidden="true" />
                  {t('skills.team.installers')}
                </h2>
                <div className="flex flex-wrap items-center gap-2 rounded-2xl border bg-card p-4">
                  <InstallerAvatars installers={detail.installers} max={12} />
                  <span className="text-xs text-muted-foreground">
                    {t('skills.team.installedBy', { count: detail.installCount })}
                  </span>
                </div>
              </section>
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}
