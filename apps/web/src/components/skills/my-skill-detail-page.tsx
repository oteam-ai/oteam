'use client';

import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { useRouter } from 'next/navigation';
import type { Agent, Skill } from '@oteam/shared';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';
import { useI18n } from '@/i18n';
import { SkillDetailPanel } from './skill-detail-panel';
import { skillsListPath } from './skills-route';
import { SkillsPageHeader } from './skills-page-header';

export interface MySkillDetailPageProps {
  skillId: string;
  /** Called after the skill is deleted; defaults to a route push. */
  onDeleted?: () => void;
  /** List URL the user came from, including search. */
  listHref?: string;
}

/** /skills/mine/[id] — full detail and management of one installed skill. */
export function MySkillDetailPage({
  skillId,
  onDeleted,
  listHref,
}: MySkillDetailPageProps): ReactElement {
  const router = useRouter();
  const { t } = useI18n();
  const [ready, setReady] = useState(false);
  const [skill, setSkill] = useState<Skill | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/login');
      return;
    }
    setReady(true);
  }, [router]);

  useEffect(() => {
    if (skill !== null) document.title = `${skill.name} - oteam`;
  }, [skill]);

  const load = useCallback((): (() => void) => {
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.allSettled([api.skill(skillId), api.agents()])
      .then(([skillResult, agentsResult]) => {
        if (cancelled) return;
        if (skillResult.status === 'fulfilled') {
          setSkill(skillResult.value);
        } else {
          setSkill(null);
          setError(t('skills.page.loadFailed'));
        }
        if (agentsResult.status === 'fulfilled') {
          setAgents(agentsResult.value);
        } else {
          setAgents([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [skillId, t]);

  useEffect(() => {
    if (!ready) return;
    return load();
  }, [ready, load, nonce]);

  return (
    <div className="min-h-dvh bg-background">
      <SkillsPageHeader
        right={null}
        backHref={listHref ?? skillsListPath({ tab: 'mine' })}
        backLabel={t('skills.page.backToList')}
      />
      <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-5 sm:px-6 sm:pt-6">
        {!ready || loading ? (
          <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('skills.loading')}
          </div>
        ) : error !== '' || skill === null ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-16 text-center">
            <p className="text-sm text-destructive">
              {error === '' ? t('skills.page.notFound') : error}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setNonce((value) => value + 1)}
            >
              {t('skills.retry')}
            </Button>
          </div>
        ) : (
          <SkillDetailPanel
            skill={skill}
            agents={agents}
            onSkillUpdated={(updated) => setSkill(updated)}
            onDeleted={onDeleted ?? (() => router.push('/chat'))}
          />
        )}
      </main>
    </div>
  );
}
