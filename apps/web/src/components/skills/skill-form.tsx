'use client';

import { useState, type FormEvent, type ReactElement } from 'react';
import type { Skill, SkillVisibility } from '@oteam/shared';
import { Loader2, Lock, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

export interface SkillFormProps {
  mode: 'create' | 'edit';
  initial?: Skill;
  /** Edit mode calls api.updateSkill; create mode calls api.createSkill. */
  onCancel: () => void;
  onSaved: (skill: Skill) => void;
  onError?: (message: string) => void;
}

const MAX_TAGS = 8;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Suggest a kebab-case identifier from the display name. Non-ASCII letters and
 * digits are replaced with `-`, then leading/trailing/repeated hyphens collapse.
 * Names made only of CJK characters therefore yield an empty suggestion and the
 * caller asks the user to type one manually.
 */
function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseTags(value: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of value.split(',')) {
    const tag = part.trim();
    if (tag === '' || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length >= MAX_TAGS) break;
  }
  return tags;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message !== '' ? err.message : fallback;
}

/** Create / edit form for an installed skill. Rendered inline in the skills dialog. */
export function SkillForm({
  mode,
  initial,
  onCancel,
  onSaved,
  onError,
}: SkillFormProps): ReactElement {
  const { t } = useI18n();
  const editing = mode === 'edit' && initial !== undefined;

  const [name, setName] = useState(initial?.name ?? '');
  const [slug, setSlug] = useState(initial?.slug ?? '');
  const [slugTouched, setSlugTouched] = useState(editing);
  const [description, setDescription] = useState(initial?.description ?? '');
  const [instructions, setInstructions] = useState(initial?.instructions ?? '');
  const [tagsText, setTagsText] = useState((initial?.tags ?? []).join(', '));
  const [visibility, setVisibility] = useState<SkillVisibility>(
    initial?.visibility ?? 'private',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const suggestedSlug = slugify(name);
  const showSlugHint = !editing && name.trim() !== '' && suggestedSlug === '';

  function handleNameChange(value: string): void {
    setName(value);
    if (!editing && !slugTouched) {
      setSlug(slugify(value));
    }
  }

  function handleSlugChange(value: string): void {
    setSlugTouched(true);
    setSlug(value.toLowerCase());
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) return;

    const trimmedName = name.trim();
    const trimmedSlug = slug.trim();
    if (!editing) {
      if (trimmedSlug === '') {
        setError(showSlugHint ? t('skills.slugHint') : t('skills.slugInvalid'));
        return;
      }
      if (!SLUG_PATTERN.test(trimmedSlug)) {
        setError(t('skills.slugInvalid'));
        return;
      }
    }

    setSaving(true);
    setError('');
    const tags = parseTags(tagsText);
    try {
      const saved =
        editing && initial !== undefined
          ? await api.updateSkill(initial.id, {
              name: trimmedName,
              description: description.trim(),
              instructions,
              tags,
              visibility,
            })
          : await api.createSkill({
              name: trimmedName,
              slug: trimmedSlug,
              description: description.trim(),
              instructions,
              tags,
              visibility,
            });
      onSaved(saved);
    } catch (err) {
      const message = errorMessage(err, t('skills.saveFailed'));
      setError(message);
      onError?.(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="flex h-full min-h-0 flex-col"
    >
      <div className="shrink-0 border-b px-4 py-3 sm:px-6 sm:py-4">
        <h3 className="text-base font-semibold">
          {editing ? t('skills.editTitle') : t('skills.createTitle')}
        </h3>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="skill-name">{t('skills.name')}</Label>
            <Input
              id="skill-name"
              value={name}
              onChange={(event) => handleNameChange(event.target.value)}
              placeholder={t('skills.namePlaceholder')}
              maxLength={64}
              required
              pattern=".*\S.*"
              autoComplete="off"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="skill-slug">{t('skills.slug')}</Label>
            <Input
              id="skill-slug"
              value={slug}
              onChange={(event) => handleSlugChange(event.target.value)}
              readOnly={editing}
              aria-readonly={editing}
              placeholder="code-review"
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
              className={cn('font-mono', editing && 'bg-muted/60 text-muted-foreground')}
            />
            {showSlugHint ? (
              <p className="text-xs text-amber-600">{t('skills.slugHint')}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="skill-description">{t('skills.description')}</Label>
            <Textarea
              id="skill-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t('skills.descriptionPlaceholder')}
              rows={3}
              maxLength={1024}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="skill-instructions">{t('skills.instructions')}</Label>
            <Textarea
              id="skill-instructions"
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
              placeholder={t('skills.instructionsPlaceholder')}
              rows={10}
              maxLength={20000}
              spellCheck={false}
              className="min-h-[220px] font-mono text-xs leading-relaxed"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="skill-tags">{t('skills.tags')}</Label>
            <Input
              id="skill-tags"
              value={tagsText}
              onChange={(event) => setTagsText(event.target.value)}
              placeholder={t('skills.tagsPlaceholder')}
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">{t('skills.tagsHint')}</p>
          </div>

          <div className="space-y-1.5">
            <Label>{t('skills.visibility')}</Label>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('skills.visibility')}>
              {(['private', 'team'] as const).map((option) => {
                const active = visibility === option;
                const Icon = option === 'private' ? Lock : Users;
                const label =
                  option === 'private'
                    ? t('skills.visibility.private')
                    : t('skills.visibility.team');
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setVisibility(option)}
                    className={cn(
                      'flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm transition-colors',
                      active
                        ? 'border-transparent bg-[var(--oteam-nav-hover)] text-foreground'
                        : 'bg-background text-muted-foreground hover:bg-[var(--oteam-nav-hover)] hover:text-foreground',
                    )}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">{t('skills.visibilityHint')}</p>
          </div>
        </div>
      </div>

      <div className="shrink-0 border-t px-4 py-3 sm:px-6">
        {error ? <p className="mb-2 text-xs text-destructive">{error}</p> : null}
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>
            {t('skills.cancel')}
          </Button>
          <Button type="submit" disabled={saving}>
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
      </div>
    </form>
  );
}
