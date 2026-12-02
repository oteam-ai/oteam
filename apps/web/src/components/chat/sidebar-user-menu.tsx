'use client';

import { BarChart3, BookOpen, LogOut, Plug, Settings, Sparkles } from 'lucide-react';
import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { User } from '@oteam/shared';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

interface SidebarUserMenuProps {
  user: User | null;
  collapsed: boolean;
  onOpenSettings: () => void;
  onOpenSkills: () => void;
  onOpenKnowledge: () => void;
  onOpenUsage: () => void;
  onOpenMcp: () => void;
  onLogout: () => void;
}

export function SidebarUserMenu({
  user,
  collapsed,
  onOpenSettings,
  onOpenSkills,
  onOpenKnowledge,
  onOpenUsage,
  onOpenMcp,
  onLogout,
}: SidebarUserMenuProps) {
  const { t } = useI18n();
  const [anchor, setAnchor] = useState<{ left: number; bottom: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const identity = user?.name || user?.email || '?';

  const closeMenu = useCallback((): void => setAnchor(null), []);

  useEffect(() => {
    if (anchor === null) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      closeMenu();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        closeMenu();
        triggerRef.current?.focus();
      }
    };
    const close = (): void => closeMenu();
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', close);
    };
  }, [anchor, closeMenu]);

  function toggleMenu(): void {
    if (anchor !== null) {
      closeMenu();
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect === undefined) return;
    const preferredLeft = collapsed ? rect.right + 8 : rect.left;
    const left = Math.min(Math.max(8, preferredLeft), Math.max(8, window.innerWidth - 240));
    setAnchor({ left, bottom: Math.max(8, window.innerHeight - rect.top + 8) });
  }

  const items = [
    { key: 'skills', label: t('chat.skills'), Icon: Sparkles, run: onOpenSkills },
    { key: 'mcp', label: t('chat.mcp'), Icon: Plug, run: onOpenMcp },
    { key: 'knowledge', label: t('chat.knowledge'), Icon: BookOpen, run: onOpenKnowledge },
    { key: 'usage', label: t('chat.usage'), Icon: BarChart3, run: onOpenUsage },
    ...(collapsed
      ? [{ key: 'settings', label: t('settings.title'), Icon: Settings, run: onOpenSettings }]
      : []),
    { key: 'logout', label: t('chat.logout'), Icon: LogOut, run: onLogout },
  ];

  return (
    <>
      <div className={cn('flex shrink-0 items-center', collapsed ? 'size-10' : 'h-12 w-full')}>
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={anchor !== null}
          aria-controls={anchor === null ? undefined : menuId}
          aria-label={t('chat.userMenu', { name: identity })}
          title={collapsed ? identity : undefined}
          onClick={toggleMenu}
          className={cn(
            'flex min-w-0 cursor-pointer items-center rounded-xl text-left text-foreground transition-colors hover:bg-[var(--oteam-nav-hover)]',
            collapsed ? 'size-10 justify-center' : 'h-12 flex-1 gap-2.5 pl-2 pr-1',
          )}
        >
          {user?.avatar ? (
            // eslint-disable-next-line @next/next/no-img-element -- data URL avatar
            <img src={user.avatar} alt="" className="size-7 shrink-0 rounded-full object-cover" />
          ) : (
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#34373c] text-sm font-medium text-white">
              {identity.slice(0, 1).toUpperCase()}
            </span>
          )}
          {collapsed ? null : (
            <span className="min-w-0 flex-1 truncate text-sm leading-5">{user?.name || '-'}</span>
          )}
        </button>
        {collapsed ? null : (
          <button
            type="button"
            aria-label={t('settings.title')}
            title={t('settings.title')}
            onClick={() => {
              closeMenu();
              onOpenSettings();
            }}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-[var(--oteam-nav-hover)] hover:text-foreground"
          >
            <Settings className="size-4" />
          </button>
        )}
      </div>
      {anchor !== null
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              aria-label={t('chat.userMenu', { name: identity })}
              style={{ left: anchor.left, bottom: anchor.bottom }}
              className="fixed z-[60] w-[232px] max-w-[calc(100vw-1rem)] rounded-2xl bg-[rgba(248,249,250,0.72)] p-1 shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)] backdrop-blur-[40px] backdrop-saturate-150 dark:bg-[rgba(67,69,74,0.72)] dark:shadow-[0_0_0_0.5px_rgba(255,255,255,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)]"
            >
              {items.map((item) => (
                <Fragment key={item.key}>
                  {item.key === 'logout' ? (
                    <div role="separator" aria-orientation="horizontal" className="mx-2 my-1 h-px bg-border" />
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenu();
                      item.run();
                    }}
                    className={cn(
                      'flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-1.5 text-left text-sm font-normal text-foreground transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:hover:bg-white/[0.08]',
                      item.key === 'logout' && 'text-destructive hover:bg-destructive/10 hover:text-destructive',
                    )}
                  >
                    <item.Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span>{item.label}</span>
                  </button>
                </Fragment>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
