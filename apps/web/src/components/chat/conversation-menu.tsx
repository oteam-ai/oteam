'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Conversation } from '@oteam/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import {
  DshArchive, DshBranch, DshCopy, DshEdit, DshPinFill, DshPinOutline,
} from './dsh-icons';

export interface MenuAnchor {
  left: number;
  top: number;
}

interface ConversationActionsMenuProps {
  conversation: Conversation;
  anchor: MenuAnchor;
  onClose: () => void;
  onTogglePin: (conversation: Conversation) => void;
  onRename: (conversation: Conversation) => void;
  onFork: (conversation: Conversation) => void;
  onArchive: (conversation: Conversation) => void;
  onCopyId: (conversation: Conversation) => void;
}

/** Dropdown opened from a conversation row's "…" control. */
export function ConversationActionsMenu({
  conversation,
  anchor,
  onClose,
  onTogglePin,
  onRename,
  onFork,
  onArchive,
  onCopyId,
}: ConversationActionsMenuProps) {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    const close = (): void => onClose();
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [onClose]);

  const items = [
    {
      key: 'pin',
      icon: conversation.pinned ? DshPinFill : DshPinOutline,
      label: conversation.pinned ? t('chat.unpinConversation') : t('chat.pinConversation'),
      run: () => onTogglePin(conversation),
    },
    {
      key: 'rename',
      icon: DshEdit,
      label: t('chat.renameConversation'),
      run: () => onRename(conversation),
    },
    {
      key: 'fork',
      icon: DshBranch,
      label: t('chat.forkConversation'),
      run: () => onFork(conversation),
    },
    {
      key: 'archive',
      icon: DshArchive,
      label: t('chat.archiveConversation'),
      run: () => onArchive(conversation),
    },
    {
      key: 'copy',
      icon: DshCopy,
      label: t('chat.copySessionId'),
      run: () => onCopyId(conversation),
    },
  ];

  return createPortal(
    <div
      ref={rootRef}
      role="menu"
      aria-label={t('chat.moreActions')}
      style={{ left: anchor.left, top: anchor.top }}
      className="fixed z-[60] min-w-[144px] max-w-[240px] rounded-2xl bg-[rgba(248,249,250,0.58)] p-1 shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)] backdrop-blur-[40px] backdrop-saturate-150 dark:bg-[rgba(67,69,74,0.45)] dark:shadow-[0_0_0_0.5px_rgba(255,255,255,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)]"
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            item.run();
          }}
          className="flex min-h-[34px] w-full cursor-pointer items-center gap-1.5 rounded-[12px] px-2 py-1.5 text-left text-[13px] leading-5 text-[#0F1115] transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:text-[#F9FAFB] dark:hover:bg-white/[0.08]"
        >
          <span className="inline-flex size-3.5 shrink-0 items-center justify-center text-[#353638] dark:text-[#EBEEF2]">
            <item.icon size={14} />
          </span>
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}

interface RenameConversationDialogProps {
  conversation: Conversation | null;
  onClose: () => void;
  onSave: (title: string) => void;
}

/** Small inline dialog used by the row menu's "rename" action. */
export function RenameConversationDialog({
  conversation,
  onClose,
  onSave,
}: RenameConversationDialogProps) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const trimmed = value.trim();

  useEffect(() => {
    if (conversation !== null) setValue(conversation.title);
  }, [conversation]);

  return (
    <Dialog
      open={conversation !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="w-[calc(100vw-2rem)] max-w-[420px] gap-4 rounded-2xl p-6">
        <DialogHeader>
          <DialogTitle className="text-base font-medium">
            {t('chat.renameTitle')}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed === '') return;
            onSave(trimmed);
          }}
        >
          <Input
            autoFocus
            value={value}
            maxLength={200}
            placeholder={t('chat.renamePlaceholder')}
            onChange={(event) => setValue(event.target.value)}
            className="h-10"
          />
          <div className="mt-4 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className={cn('h-9 rounded-xl px-4 font-normal')}
              onClick={onClose}
            >
              {t('settings.cancel')}
            </Button>
            <Button
              type="submit"
              className="h-9 rounded-xl px-4 font-normal"
              disabled={trimmed === ''}
            >
              {t('settings.save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Small ghost icon button used by the hover action strip. */
export function RowActionButton({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick(event);
      }}
      className="flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-[#81858C] transition-colors hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:text-[#F9FAFB]"
    >
      {children}
    </button>
  );
}
