'use client';

import type { ReactElement } from 'react';
import type { TeamInstaller } from '@oteam/shared';
import { cn } from '@/lib/utils';
import { letterInitial, letterMarkColor } from './skill-letter-icon';

/** Overlapping circular avatars for the colleagues who installed a team skill. */
export function InstallerAvatars({
  installers,
  max = 4,
  className,
}: {
  installers: TeamInstaller[];
  max?: number;
  className?: string;
}): ReactElement | null {
  if (installers.length === 0) return null;
  const visible = installers.slice(0, max);
  const extra = installers.length - visible.length;

  return (
    <div className={cn('flex items-center', className)}>
      {visible.map((installer, index) => (
        <span
          key={installer.id}
          title={installer.name}
          className={cn(
            'relative inline-flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-background text-[11px] font-medium',
            installer.avatar
              ? 'bg-muted text-muted-foreground'
              : 'text-white',
            index > 0 && '-ml-2',
          )}
          style={
            installer.avatar
              ? undefined
              : { backgroundColor: letterMarkColor(installer.id || installer.name) }
          }
        >
          {installer.avatar ? (
            // eslint-disable-next-line @next/next/no-img-element -- data URL avatar
            <img
              src={installer.avatar}
              alt=""
              className="size-full object-cover"
            />
          ) : (
            letterInitial(installer.name)
          )}
        </span>
      ))}
      {extra > 0 ? (
        <span className="-ml-2 inline-flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-background bg-muted text-[10px] font-medium text-muted-foreground">
          +{extra}
        </span>
      ) : null}
    </div>
  );
}
