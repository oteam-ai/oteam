'use client';

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Skill, TeamSkillDetail } from '@oteam/shared';
import { Check, Download, EllipsisVertical, Loader2, Pencil, Share2, ShieldAlert, Users } from 'lucide-react';
import { Markdown } from '@/components/chat/markdown';
import { Button, buttonVariants } from '@/components/ui/button';
import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';
import { notifySkillsUpdated } from '@/lib/skill-events';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { InstallerAvatars } from './installer-avatars';
import { SkillForm } from './skill-form';
import { SkillShareDialog } from './skill-share-dialog';
import { SkillSourceBadge } from './skill-source-badge';
import { mineSkillPath, skillsListPath } from './skills-route';
import { SkillsPageHeader } from './skills-page-header';
import { errorMessage } from './skills-format';

export interface TeamSkillDetailPageProps {
  teamKey: string | null;
  /** List URL the user came from, including search. */
  listHref?: string;
}

/** /skills/team/$source/$id — a skill shared by team colleagues. */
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
  const [ownedSkill, setOwnedSkill] = useState<Skill | null>(null);
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [menuBusy, setMenuBusy] = useState(false);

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
      notifySkillsUpdated();
    } catch (err) {
      setInstallError(errorMessage(err, t('skills.installFailed')));
    } finally {
      setInstalling(false);
    }
  }

  async function openOwned(action: 'edit' | 'share'): Promise<void> {
    if (mySkillId === null || menuBusy) return;
    setMenuBusy(true);
    setInstallError('');
    try {
      const skill =
        ownedSkill?.id === mySkillId ? ownedSkill : await api.skill(mySkillId);
      setOwnedSkill(skill);
      if (action === 'edit') setEditing(true);
      else setSharing(true);
    } catch (err) {
      setInstallError(errorMessage(err, t('skills.page.loadFailed')));
    } finally {
      setMenuBusy(false);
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
        ) : editing && ownedSkill !== null ? (
          <div className="h-[min(80dvh,760px)] overflow-hidden rounded-2xl border bg-background">
            <SkillForm
              mode="edit"
              initial={ownedSkill}
              onCancel={() => setEditing(false)}
              onSaved={(updated) => {
                setOwnedSkill(updated);
                setEditing(false);
              }}
            />
          </div>
        ) : detail !== null ? (
          <div className="flex flex-col lg:flex-row lg:items-start lg:gap-10">
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h1 className="text-xl font-semibold sm:text-2xl">{detail.name}</h1>
                  <SkillSourceBadge source={detail.source} />
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {mySkillId !== null ? (
                    <Link
                      href={mineSkillPath(mySkillId)}
                      className={cn(
                        buttonVariants({ variant: 'outline' }),
                        'justify-center gap-1.5',
                      )}
                    >
                      <Check className="size-3.5" />
                      {t('skills.installed')}
                    </Link>
                  ) : (
                    <Button
                      type="button"
                      className="justify-center gap-2"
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
                  <TeamSkillMenu
                    busy={menuBusy}
                    disabled={mySkillId === null}
                    editLabel={t('skills.edit')}
                    shareLabel={t('skills.share')}
                    moreLabel={t('chat.moreActions')}
                    onEdit={() => void openOwned('edit')}
                    onShare={() => void openOwned('share')}
                  />
                </div>
              </div>
              {installed ? (
                <p className="mt-2 text-right text-[11px] text-green-600 dark:text-green-400">
                  {t('skills.installSuccess')}
                </p>
              ) : null}
              {installError !== '' ? (
                <p className="mt-2 text-right text-[11px] text-destructive">{installError}</p>
              ) : null}

              <div className="mt-3 min-w-0">
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {detail.description}
                </p>
                {detail.tags.length > 0 ? (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {detail.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full border bg-muted/50 px-2.5 py-0.5 text-[11px] text-muted-foreground"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Users className="size-3.5" aria-hidden="true" />
                  <InstallerAvatars installers={detail.installers} max={5} />
                  <span>
                    {t('skills.team.installedBy', { count: detail.installCount })}
                  </span>
                </div>
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                  <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('skills.warning')}</span>
                </div>
              </div>

              <section className="mt-6 min-w-0">
                <div className="flex items-center gap-5 border-b">
                  <span className="relative -mb-px border-b-2 border-foreground pb-2 pt-1 text-sm font-medium text-foreground">
                    {t('skills.tab.overview')}
                  </span>
                </div>
              </section>
              <section className="mt-6 min-w-0">
                <Markdown content={detail.instructions} className="text-sm [&>*:first-child]:mt-0" />
              </section>
            </div>
            <aside className="hidden lg:block lg:w-[340px] lg:shrink-0" aria-hidden="true" />
          </div>
        ) : null}
        {sharing && ownedSkill !== null ? (
          <SkillShareDialog
            open
            onOpenChange={(next) => {
              if (!next) setSharing(false);
            }}
            skill={ownedSkill}
            onSaved={(updated) => {
              setOwnedSkill(updated);
              setSharing(false);
            }}
          />
        ) : null}
      </main>
    </div>
  );
}

function TeamSkillMenu({
  busy,
  disabled,
  editLabel,
  shareLabel,
  moreLabel,
  onEdit,
  onShare,
}: {
  busy: boolean;
  disabled: boolean;
  editLabel: string;
  shareLabel: string;
  moreLabel: string;
  onEdit: () => void;
  onShare: () => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent): void {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={moreLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen((value) => !value)}
      >
        {busy ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <EllipsisVertical className="size-4" />
        )}
      </Button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-30 mt-1 min-w-36 rounded-xl border bg-popover p-1 text-popover-foreground shadow-md"
        >
          <button
            type="button"
            role="menuitem"
            disabled={disabled || busy}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
            onClick={() => {
              setOpen(false);
              onEdit();
            }}
          >
            <Pencil className="size-4" aria-hidden="true" />
            {editLabel}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={disabled || busy}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
            onClick={() => {
              setOpen(false);
              onShare();
            }}
          >
            <Share2 className="size-4" aria-hidden="true" />
            {shareLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}
