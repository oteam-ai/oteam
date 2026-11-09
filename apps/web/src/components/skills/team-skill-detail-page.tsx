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
import { SkillsPageHeader } from './skills-page-header';
import { errorMessage, skillSourceLabel } from './skills-format';

export interface TeamSkillDetailPageProps {
  teamKey: string | null;
}

/** /skills/team/detail?key= — a skill shared by team colleagues. */
export function TeamSkillDetailPage({
  teamKey,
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

  return (
    <div className="min-h-dvh bg-background">
      <SkillsPageHeader
        right={null}
        backHref="/skills?tab=team"
        backLabel={t('skills.page.backToList')}
        title={detail?.name ?? t('skills.tabs.team')}
        subtitle={detail !== null ? skillSourceLabel(t, detail.source) : undefined}
      />
      <main className="mx-auto w-full max-w-4xl px-4 pb-16 pt-5 sm:px-6 sm:pt-6">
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
              href="/skills?tab=team"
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
          <div className="space-y-4">
            <section className="rounded-2xl border bg-card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold">{detail.name}</h2>
                    <SkillSourceBadge source={detail.source} />
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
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
                </div>

                <div className="flex shrink-0 flex-col items-end gap-2">
                  {mySkillId !== null ? (
                    <Link
                      href={`/skills/mine/${encodeURIComponent(mySkillId)}`}
                      className={cn(buttonVariants({ size: 'sm' }), 'gap-1.5')}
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
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Download className="size-4" />
                      )}
                      {installing ? t('skills.installing') : t('skills.install')}
                    </Button>
                  )}
                  {installed ? (
                    <span className="text-[11px] text-green-600 dark:text-green-400">
                      {t('skills.installSuccess')}
                    </span>
                  ) : null}
                  {installError !== '' ? (
                    <span className="max-w-[220px] text-right text-[11px] text-destructive">
                      {installError}
                    </span>
                  ) : null}
                </div>
              </div>
            </section>

            <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
              <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span>{t('skills.warning')}</span>
            </div>

            <section>
              <h3 className="mb-2 text-sm font-medium">{t('skills.content')}</h3>
              <div className="max-h-[70vh] overflow-y-auto rounded-2xl border bg-card p-5">
                <Markdown content={detail.instructions} className="text-sm" />
              </div>
            </section>

            <section>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
                <Users className="size-4" aria-hidden="true" />
                {t('skills.team.installers')}
              </h3>
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border bg-card p-4">
                <InstallerAvatars installers={detail.installers} max={12} />
                <span className="text-xs text-muted-foreground">
                  {t('skills.team.installedBy', { count: detail.installCount })}
                </span>
              </div>
            </section>
          </div>
        ) : null}
      </main>
    </div>
  );
}
