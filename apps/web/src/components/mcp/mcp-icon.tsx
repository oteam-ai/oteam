'use client';

import { useState, type ReactElement } from 'react';
import { Plug } from 'lucide-react';
import { letterInitial, letterMarkColor } from '@/components/skills/skill-letter-icon';
import { cn } from '@/lib/utils';

/** Plug mark used for MCP navigation and headers. */
export function McpPlug({ className }: { className?: string }): ReactElement {
  return <Plug className={className} strokeWidth={1.75} />;
}

/**
 * MCP server mark: the name's first letter on a deterministic color, matching
 * the skill letter marks so a server keeps its color across refreshes.
 */
export function McpLetterIcon({
  name,
  seed,
  className,
}: {
  name: string;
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

/** Project/brand avatar with a letter-mark fallback and no chrome once loaded. */
export function McpAvatar({
  name,
  seed,
  avatarUrl,
  className,
}: {
  name: string;
  seed?: string;
  avatarUrl?: string | null;
  className?: string;
}): ReactElement {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  if (avatarUrl === undefined || avatarUrl === null || avatarUrl === '' || failed) {
    return <McpLetterIcon name={name} seed={seed} className={className} />;
  }
  return (
    <img
      src={avatarUrl}
      alt=""
      aria-hidden="true"
      loading="lazy"
      referrerPolicy="no-referrer"
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
      className={cn(
        'shrink-0 rounded-lg object-contain transition-colors',
        loaded ? '' : 'bg-neutral-400 dark:bg-neutral-600',
        className ?? 'size-9',
      )}
    />
  );
}