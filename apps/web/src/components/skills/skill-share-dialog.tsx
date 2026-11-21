'use client';

import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { Skill, SkillColleague, SkillVisibility } from '@oteam/shared';
import { Loader2, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { notifySkillsUpdated } from '@/lib/skill-events';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

export interface SkillShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  skill: Skill;
  onSaved: (skill: Skill) => void;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message !== '' ? err.message : fallback;
}

/** Colleague picker for sharing an installed skill (team visibility or named users). */
export function SkillShareDialog({
  open,
  onOpenChange,
  skill,
  onSaved,
}: SkillShareDialogProps): ReactElement {
  const { t } = useI18n();
  const [colleagues, setColleagues] = useState<SkillColleague[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [team, setTeam] = useState(skill.visibility === 'team');
  const [selectedIds, setSelectedIds] = useState<string[]>(skill.sharedUserIds);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const loadColleagues = useCallback(async (): Promise<void> => {
    setLoading(true);
    setLoadError('');
    try {
      setColleagues(await api.skillColleagues());
    } catch {
      setLoadError(t('skills.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setTeam(skill.visibility === 'team');
    setSelectedIds(skill.sharedUserIds);
    setError('');
    void loadColleagues();
  }, [open, skill, loadColleagues]);

  const query = search.trim().toLowerCase();
  const filtered = colleagues.filter(
    (colleague) =>
      query === '' ||
      colleague.name.toLowerCase().includes(query) ||
      colleague.email.toLowerCase().includes(query),
  );

  function toggleColleague(id: string): void {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function handleSave(): Promise<void> {
    if (saving) return;
    setSaving(true);
    setError('');
    const targetVisibility: SkillVisibility = team ? 'team' : 'private';
    try {
      if (skill.visibility !== targetVisibility) {
        await api.updateSkill(skill.id, { visibility: targetVisibility });
      }
      let updated = await api.setSkillShares(skill.id, selectedIds);
      if (updated.visibility !== targetVisibility) {
        updated = await api.skill(skill.id);
      }
      onSaved(updated);
      notifySkillsUpdated();
    } catch (err) {
      setError(errorMessage(err, t('skills.shareFailed')));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        className="flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg flex-col gap-0 overflow-hidden rounded-2xl p-0"
      >
        <DialogHeader className="flex shrink-0 flex-row items-start justify-between gap-3 border-b px-4 py-3 sm:px-5 sm:py-4">
          <div className="min-w-0 space-y-1">
            <DialogTitle className="text-base font-semibold">{t('skills.shareTitle')}</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
              {t('skills.shareHint')}
            </DialogDescription>
          </div>
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('skills.close')}
              className="-mr-2 shrink-0 text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" />
            </Button>
          </DialogClose>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 transition-colors hover:bg-[var(--oteam-nav-hover)]">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0"
              checked={team}
              onChange={(event) => setTeam(event.target.checked)}
            />
            <span className="min-w-0">
              <span className="block text-sm">{t('skills.shareTeam')}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {t('skills.shareTeamHint')}
              </span>
            </span>
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label>{t('skills.shareUsers')}</Label>
              <span className="text-xs text-muted-foreground">
                {selectedIds.length}
              </span>
            </div>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('skills.shareSearch')}
                aria-label={t('skills.shareSearch')}
                className="pl-9"
                autoComplete="off"
              />
            </div>

            {loading ? (
              <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                {t('skills.loading')}
              </p>
            ) : loadError ? (
              <div className="space-y-2 py-4">
                <p className="text-sm text-destructive">{loadError}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => void loadColleagues()}>
                  {t('skills.retry')}
                </Button>
              </div>
            ) : (
              <div className="max-h-64 space-y-0.5 overflow-y-auto rounded-xl border p-1">
                {filtered.map((colleague) => {
                  const checked = selectedIds.includes(colleague.id);
                  return (
                    <label
                      key={colleague.id}
                      className={cn(
                        'flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors',
                        checked
                          ? 'bg-[var(--oteam-nav-hover)]'
                          : 'hover:bg-[var(--oteam-nav-hover)]',
                      )}
                    >
                      <input
                        type="checkbox"
                        className="size-4 shrink-0"
                        checked={checked}
                        onChange={() => toggleColleague(colleague.id)}
                      />
                      {colleague.avatar ? (
                        // eslint-disable-next-line @next/next/no-img-element -- data URL avatar
                        <img
                          src={colleague.avatar}
                          alt=""
                          className="size-7 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">
                          {(colleague.name || colleague.email).slice(0, 1).toUpperCase() || '?'}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">
                          {colleague.name || colleague.email}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {colleague.email}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-4 py-3 sm:px-5">
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            {t('skills.cancel')}
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={saving}>
            {saving ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                {t('skills.saving')}
              </>
            ) : (
              t('skills.save')
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
