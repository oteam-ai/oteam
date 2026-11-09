'use client';

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { Agent, Skill } from '@oteam/shared';
import {
  Check,
  Globe,
  Loader2,
  Pencil,
  Share2,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import { Markdown } from '@/components/chat/markdown';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { SkillForm } from './skill-form';
import { SkillShareDialog } from './skill-share-dialog';
import { SkillSourceBadge } from './skill-source-badge';
import { errorMessage } from './skills-format';

export interface SkillDetailPanelProps {
  skill: Skill;
  agents: Agent[];
  onSkillUpdated: (skill: Skill) => void;
  onDeleted: () => void;
}

function AgentPicker({
  agents,
  selectedIds,
  onToggle,
}: {
  agents: Agent[];
  selectedIds: string[];
  onToggle: (agentId: string) => void;
}): ReactElement {
  const { t } = useI18n();
  if (agents.length === 0) {
    return <p className="text-xs text-muted-foreground">{t('skills.noAgents')}</p>;
  }
  return (
    <div className="space-y-1">
      {agents.map((agent) => {
        const checked = selectedIds.includes(agent.id);
        return (
          <label
            key={agent.id}
            className={cn(
              'flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors',
              checked
                ? 'bg-[var(--oteam-nav-hover)]'
                : 'hover:bg-[var(--oteam-nav-hover)]',
            )}
          >
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0"
              checked={checked}
              onChange={() => onToggle(agent.id)}
            />
            <span className="min-w-0">
              <span className="block truncate text-sm">{agent.name}</span>
              {agent.description ? (
                <span className="block truncate text-xs text-muted-foreground">
                  {agent.description}
                </span>
              ) : null}
            </span>
          </label>
        );
      })}
    </div>
  );
}

/**
 * Full detail + management panel for one installed skill, used by the
 * standalone /skills/mine/[id] page. Ported from the former dialog detail pane.
 */
export function SkillDetailPanel({
  skill,
  agents,
  onSkillUpdated,
  onDeleted,
}: SkillDetailPanelProps): ReactElement {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [agentSelection, setAgentSelection] = useState<string[]>(skill.agentIds);
  const [publishedSelection, setPublishedSelection] = useState<string[]>(
    skill.publishedAgentIds,
  );
  const [agentsSaving, setAgentsSaving] = useState(false);
  const [publishSaving, setPublishSaving] = useState(false);
  const [visibilitySaving, setVisibilitySaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const noticeTimer = useRef<number | null>(null);

  useEffect(() => {
    setAgentSelection(skill.agentIds);
  }, [skill.id, skill.agentIds]);

  useEffect(() => {
    setPublishedSelection(skill.publishedAgentIds);
  }, [skill.id, skill.publishedAgentIds]);

  useEffect(() => {
    setConfirmDelete(false);
    setActionError('');
    setNotice('');
  }, [skill.id]);

  useEffect(
    () => () => {
      if (noticeTimer.current !== null) {
        window.clearTimeout(noticeTimer.current);
      }
    },
    [],
  );

  const flash = useCallback((message: string): void => {
    setNotice(message);
    if (noticeTimer.current !== null) {
      window.clearTimeout(noticeTimer.current);
    }
    noticeTimer.current = window.setTimeout(() => setNotice(''), 2600);
  }, []);

  function toggleAgent(agentId: string): void {
    setAgentSelection((prev) =>
      prev.includes(agentId)
        ? prev.filter((item) => item !== agentId)
        : [...prev, agentId],
    );
  }

  function togglePublished(agentId: string): void {
    setPublishedSelection((prev) =>
      prev.includes(agentId)
        ? prev.filter((item) => item !== agentId)
        : [...prev, agentId],
    );
  }

  async function saveAgentPresets(): Promise<void> {
    setAgentsSaving(true);
    setActionError('');
    try {
      const updated = await api.setSkillAgents(skill.id, agentSelection);
      onSkillUpdated(updated);
      flash(t('skills.agentsSaved'));
    } catch (err) {
      setActionError(errorMessage(err, t('skills.saveFailed')));
    } finally {
      setAgentsSaving(false);
    }
  }

  async function savePublish(): Promise<void> {
    setPublishSaving(true);
    setActionError('');
    try {
      const updated = await api.setSkillPublish(skill.id, publishedSelection);
      onSkillUpdated(updated);
      flash(t('skills.publishSaved'));
    } catch (err) {
      setActionError(errorMessage(err, t('skills.saveFailed')));
    } finally {
      setPublishSaving(false);
    }
  }

  async function makeTeamVisible(): Promise<void> {
    setVisibilitySaving(true);
    setActionError('');
    try {
      const updated = await api.updateSkill(skill.id, { visibility: 'team' });
      onSkillUpdated(updated);
      flash(t('skills.updatedToast'));
    } catch (err) {
      setActionError(errorMessage(err, t('skills.saveFailed')));
    } finally {
      setVisibilitySaving(false);
    }
  }

  async function deleteSkill(): Promise<void> {
    setDeleting(true);
    setActionError('');
    try {
      await api.deleteSkill(skill.id);
      onDeleted();
    } catch (err) {
      setActionError(errorMessage(err, t('skills.deleteFailed')));
    } finally {
      setDeleting(false);
    }
  }

  if (editing) {
    return (
      <div className="h-[min(80dvh,760px)] overflow-hidden rounded-2xl border bg-background">
        <SkillForm
          mode="edit"
          initial={skill}
          onCancel={() => setEditing(false)}
          onSaved={(updated) => {
            setEditing(false);
            onSkillUpdated(updated);
            flash(t('skills.updatedToast'));
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">{skill.name}</h2>
              {skill.visibility === 'team' ? (
                <span className="inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] leading-none text-muted-foreground">
                  {t('skills.teamBadge')}
                </span>
              ) : null}
              <SkillSourceBadge source={skill.source} />
            </div>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {skill.description}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="font-mono">{skill.slug}</span>
              <span>
                {t('skills.version')} v{skill.version}
              </span>
              <span>
                {t('skills.owner')}: {skill.ownerName}
              </span>
              <span>
                {skill.source === 'catalog'
                  ? t('skills.source.catalog')
                  : skill.source === 'custom'
                    ? t('skills.source.custom')
                    : skill.source === 'skillhub'
                      ? t('skills.source.skillhub')
                      : t('skills.source.skillsSh')}
              </span>
            </div>
            {skill.tags.length > 0 ? (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {skill.tags.map((tag) => (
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

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {skill.canManage ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setEditing(true)}
                >
                  <Pencil className="size-4" />
                  {t('skills.edit')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSharing(true)}
                >
                  <Share2 className="size-4" />
                  {t('skills.share')}
                </Button>
                {confirmDelete ? (
                  <>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={deleting}
                      onClick={() => void deleteSkill()}
                    >
                      {deleting ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Trash2 className="size-4" />
                      )}
                      {t('skills.deleteConfirm')}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                    >
                      {t('skills.cancel')}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 className="size-4" />
                    {t('skills.delete')}
                  </Button>
                )}
              </>
            ) : null}
          </div>
        </div>

        {confirmDelete ? (
          <p className="mt-3 text-xs text-destructive">
            {t('skills.deleteConfirmHint')}
          </p>
        ) : null}
      </section>

      <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
        <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
        <span>{t('skills.warning')}</span>
      </div>

      {actionError !== '' ? (
        <p className="text-xs text-destructive">{actionError}</p>
      ) : null}
      {notice !== '' ? (
        <p className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400">
          <Check className="size-3.5" />
          {notice}
        </p>
      ) : null}

      {skill.canManage ? (
        <section className="rounded-2xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <Users className="size-4" aria-hidden="true" />
              {t('skills.myAgents')}
            </h3>
            {agents.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={agentsSaving}
                onClick={() => void saveAgentPresets()}
              >
                {agentsSaving ? <Loader2 className="size-4 animate-spin" /> : null}
                {t('skills.applyAgents')}
              </Button>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('skills.myAgentsHint')}
          </p>
          <div className="mt-3">
            <AgentPicker
              agents={agents}
              selectedIds={agentSelection}
              onToggle={toggleAgent}
            />
          </div>
        </section>
      ) : null}

      {skill.canPublish ? (
        <section className="rounded-2xl border bg-card p-5">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <Globe className="size-4" aria-hidden="true" />
            {t('skills.publish')}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('skills.publishHint')}
          </p>
          {skill.visibility !== 'team' ? (
            <div className="mt-3 rounded-xl bg-muted/60 p-3">
              <p className="text-xs text-muted-foreground">
                {t('skills.publishNeedsTeam')}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                disabled={visibilitySaving}
                onClick={() => void makeTeamVisible()}
              >
                {visibilitySaving ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Users className="size-4" />
                )}
                {t('skills.setTeamFirst')}
              </Button>
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              <AgentPicker
                agents={agents}
                selectedIds={publishedSelection}
                onToggle={togglePublished}
              />
              {agents.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={publishSaving}
                  onClick={() => void savePublish()}
                >
                  {publishSaving ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Globe className="size-4" />
                  )}
                  {t('skills.publish')}
                </Button>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      <section>
        <h3 className="mb-2 text-sm font-medium">{t('skills.content')}</h3>
        <div className="max-h-[70vh] overflow-y-auto rounded-2xl border bg-card p-5">
          <Markdown content={skill.instructions} className="text-sm" />
        </div>
      </section>

      {sharing ? (
        <SkillShareDialog
          open
          onOpenChange={(next) => {
            if (!next) setSharing(false);
          }}
          skill={skill}
          onSaved={(updated) => {
            setSharing(false);
            onSkillUpdated(updated);
            flash(t('skills.shareSaved'));
          }}
        />
      ) : null}
    </div>
  );
}
