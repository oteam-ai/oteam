'use client';

import { useState, type ReactElement } from 'react';
import { cn } from '@/lib/utils';

/** Saturated backgrounds with enough contrast for a white initial. */
const LETTER_COLORS = [
  '#E25B4A',
  '#D97706',
  '#0F9F6E',
  '#0D9488',
  '#2563EB',
  '#4F46E5',
  '#7C3AED',
  '#C026D3',
  '#DB2777',
  '#475569',
] as const;

/** Stable palette index so the same name keeps the same color across renders. */
export function letterMarkColor(seed: string): string {
  let hash = 2166136261;
  for (const char of seed) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return LETTER_COLORS[(hash >>> 0) % LETTER_COLORS.length] ?? LETTER_COLORS[0];
}

export function letterInitial(name: string): string {
  const first = Array.from(name.trim())[0];
  if (first === undefined) return '?';
  return first.toLocaleUpperCase();
}

/**
 * Fallback skill mark: the name's first letter on a color chosen from the name.
 * The color is deterministic, so a skill does not change color when the list refreshes.
 */
export function SkillLetterIcon({
  name,
  seed,
  className,
}: {
  name: string;
  /** Identity used to pick the background. Defaults to the display name. */
  seed?: string;
  className?: string;
}): ReactElement {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-lg text-sm font-medium text-white',
        className,
      )}
      style={{ backgroundColor: letterMarkColor(seed ?? name) }}
    >
      {letterInitial(name)}
    </span>
  );
}

/** Skill mark: the saved remote icon, or the letter fallback when it is missing. */
export function SkillIcon({
  name,
  seed,
  iconUrl,
}: {
  name: string;
  seed?: string;
  iconUrl?: string | null;
}): ReactElement {
  const [failed, setFailed] = useState(false);
  if (iconUrl && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- remote skill icon
      <img
        src={iconUrl}
        alt=""
        className="size-9 shrink-0 rounded-lg border object-contain"
        onError={() => setFailed(true)}
      />
    );
  }
  return <SkillLetterIcon name={name} seed={seed} />;
}
