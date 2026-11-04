'use client';

import { AlertCircle, Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { FullAccessIcon, ReadOnlyIcon, WorkspaceWriteIcon } from './permission-icons';

export type PermissionMode = 'read-only' | 'workspace-write' | 'danger-full-access';
export const PERMISSION_STORAGE_KEY = 'oteam_permission_v2';
export const DEFAULT_PERMISSION: PermissionMode = 'workspace-write';
export const PERMISSION_MODES: readonly PermissionMode[] = ['read-only', 'workspace-write', 'danger-full-access'];

const MODE_ICONS = {
  'read-only': ReadOnlyIcon,
  'workspace-write': WorkspaceWriteIcon,
  'danger-full-access': FullAccessIcon,
} as const;

const MODE_LABEL_KEYS = {
  'read-only': 'chat.permission.readOnly',
  'workspace-write': 'chat.permission.workspaceWrite',
  'danger-full-access': 'chat.permission.fullAccess',
} as const;

export function readStoredPermission(): PermissionMode {
  if (typeof window === 'undefined') return DEFAULT_PERMISSION;
  try {
    const stored = window.localStorage.getItem(PERMISSION_STORAGE_KEY);
    return PERMISSION_MODES.includes(stored as PermissionMode)
      ? (stored as PermissionMode)
      : DEFAULT_PERMISSION;
  } catch {
    return DEFAULT_PERMISSION;
  }
}

interface PermissionPickerProps {
  value: PermissionMode;
  onChange: (mode: PermissionMode) => void;
  className?: string;
}

/** Controlled permission-mode selector for the chat composer. */
export function PermissionPicker({ value, onChange, className }: PermissionPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const CurrentIcon = MODE_ICONS[value];
  const currentLabel = t(MODE_LABEL_KEYS[value]);

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('chat.permission.label')}
        title={currentLabel}
        onClick={() => setOpen((current) => !current)}
        className="flex h-7 max-w-[220px] cursor-pointer items-center gap-1 rounded-[8px] py-0 pl-2 pr-1 text-[13px] font-medium leading-5 text-[#61666B] transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:text-[#CFD3D6] dark:hover:bg-white/[0.08]"
      >
        <span className="flex shrink-0 items-center [&_svg]:size-3.5">
          <CurrentIcon />
        </span>
        <span className="hidden truncate min-[480px]:inline">{currentLabel}</span>
        <ChevronDown
          className={cn(
            'size-3 shrink-0 text-[#ADB2B8] transition-transform dark:text-[#81858C]',
            open && 'rotate-180',
          )}
        />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute bottom-full left-0 z-50 mb-1 min-w-[144px] rounded-2xl bg-[rgba(248,249,250,0.72)] p-1 shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)] backdrop-blur-[40px] backdrop-saturate-150 dark:bg-[rgba(67,69,74,0.72)] dark:shadow-[0_0_0_0.5px_rgba(255,255,255,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)]"
        >
          {PERMISSION_MODES.map((mode) => {
            const ModeIcon = MODE_ICONS[mode];
            const isSelected = mode === value;
            return (
              <button
                key={mode}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                onClick={() => {
                  onChange(mode);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className="flex min-h-[34px] w-full cursor-pointer items-center gap-1.5 rounded-[12px] px-2 py-1.5 text-left text-[13px] leading-5 text-[#0F1115] transition-colors dark:text-[#F9FAFB] hover:bg-[rgba(38,49,72,0.06)] dark:hover:bg-white/[0.08]"
              >
                <span className="flex size-3.5 shrink-0 items-center justify-center text-[#0F1115] dark:text-[#F9FAFB] [&_svg]:size-3.5">
                  <ModeIcon />
                </span>
                <span className="truncate">{t(MODE_LABEL_KEYS[mode])}</span>
                {isSelected ? <Check className="ml-auto size-3.5 shrink-0" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** Risk acknowledgement shown before switching to full access. */
export function FullAccessDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const [acknowledged, setAcknowledged] = useState(false);

  useEffect(() => {
    if (open) setAcknowledged(false);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-[560px] gap-5 rounded-2xl p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-normal">
            {t('chat.permission.confirmTitle')}
          </DialogTitle>
        </DialogHeader>
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <p className="text-sm leading-relaxed">
            {t('chat.permission.confirmHint')}
          </p>
        </div>
        <label className="flex cursor-pointer items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
            className="size-4 cursor-pointer accent-foreground"
          />
          {t('chat.permission.confirmCheckbox')}
        </label>
        <div className="flex items-center justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            className="h-10 rounded-xl px-5 text-sm font-normal"
            onClick={() => onOpenChange(false)}
          >
            {t('settings.cancel')}
          </Button>
          <Button
            type="button"
            className="h-10 rounded-xl px-5 text-sm font-normal"
            disabled={!acknowledged}
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
          >
            {t('chat.permission.enableFullAccess')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
