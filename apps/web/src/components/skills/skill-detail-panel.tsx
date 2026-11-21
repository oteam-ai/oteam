'use client';

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { Agent, Skill } from '@oteam/shared';
import {
  Check,
  EllipsisVertical,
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
import { notifySkillsUpdated } from '@/lib/skill-events';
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
 * standalone /skills/me/[id] page. Ported from the former dialog detail pane.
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
      notifySkillsUpdated();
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
      notifySkillsUpdated();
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
      notifySkillsUpdated();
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
      notifySkillsUpdated();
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

  const sidePanels = skill.canManage || skill.canPublish;

  return (
    <>
      <div className="flex flex-col lg:flex-row lg:items-start lg:gap-10">
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold sm:text-2xl">{skill.name}</h1>
              {skill.visibility === 'team' ? (
                <span className="inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] leading-none text-muted-foreground">
                  {t('skills.teamBadge')}
                </span>
              ) : null}
              <SkillSourceBadge source={skill.source} />
            </div>
            {skill.canManage ? (
              <MineSkillMenu
                moreLabel={t('chat.moreActions')}
                editLabel={t('skills.edit')}
                shareLabel={t('skills.share')}
                deleteLabel={t('skills.delete')}
                onEdit={() => setEditing(true)}
                onShare={() => setSharing(true)}
                onDelete={() => setConfirmDelete(true)}
              />
            ) : null}
          </div>
          {confirmDelete ? (
            <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
              <p className="text-xs text-destructive">{t('skills.deleteConfirmHint')}</p>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={deleting}
                onClick={() => void deleteSkill()}
              >
                {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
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
            </div>
          ) : null}
          {actionError !== '' ? (
            <p className="mt-2 text-right text-xs text-destructive">{actionError}</p>
          ) : null}
          {notice !== '' ? (
            <p className="mt-2 flex items-center justify-end gap-1 text-xs text-green-600 dark:text-green-400">
              <Check className="size-3.5" />
              {notice}
            </p>
          ) : null}

          <div className="mt-3 min-w-0">
            <p className="text-sm leading-relaxed text-muted-foreground">
              {skill.description}
            </p>
            {skill.tags.length > 0 ? (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {skill.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full border bg-muted/50 px-2.5 py-0.5 text-[11px] text-muted-foreground"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="font-mono">{skill.slug}</span>
              <span>
                {t('skills.version')} v{skill.version}
              </span>
              <span>
                {t('skills.owner')}: {skill.ownerName}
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
            <Markdown content={skill.instructions} className="text-sm [&>*:first-child]:mt-0" />
          </section>
        </div>

        {sidePanels ? (
          <aside className="mt-6 flex w-full flex-col gap-4 lg:mt-0 lg:w-[340px] lg:shrink-0">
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
          </aside>
        ) : (
          <aside className="hidden lg:block lg:w-[340px] lg:shrink-0" aria-hidden="true" />
        )}
      </div>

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
    </>
  );
}

function MineSkillMenu({
  moreLabel,
  editLabel,
  shareLabel,
  deleteLabel,
  onEdit,
  onShare,
  onDelete,
}: {
  moreLabel: string;
  editLabel: string;
  shareLabel: string;
  deleteLabel: string;
  onEdit: () => void;
  onShare: () => void;
  onDelete: () => void;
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
    <div ref={rootRef} className="relative shrink-0">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={moreLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <EllipsisVertical className="size-4" />
      </Button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-30 mt-1 min-w-36 rounded-xl border bg-popover p-1 text-popover-foreground shadow-md"
        >
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-accent"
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
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-accent"
            onClick={() => {
              setOpen(false);
              onShare();
            }}
          >
            <Share2 className="size-4" aria-hidden="true" />
            {shareLabel}
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-destructive hover:bg-destructive/10"
            onClick={() => {
              setOpen(false);
              onDelete();
            }}
          >
            <Trash2 className="size-4" aria-hidden="true" />
            {deleteLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}
