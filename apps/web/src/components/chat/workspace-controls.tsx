'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Workspace } from '@oteam/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import type {
  MenuAnchor,
} from '@/components/chat/conversation-menu';
import {
  DshArchiveCheck,
  DshArchiveOff,
  DshCheck,
  DshChevronsUpDown,
  DshClock,
  DshEdit,
  DshFlatList,
  DshFolder,
  DshProjectAdd,
  DshQueue,
  DshTrash,
  DshWorkspaceTree,
} from '@/components/chat/dsh-icons';
import type { WorkspaceViewOptions } from '@/lib/workspace-view';

interface WorkspaceViewMenuProps {
  anchor: MenuAnchor;
  value: WorkspaceViewOptions;
  onChange: (next: WorkspaceViewOptions) => void;
  onClose: () => void;
}

interface Entry {
  kind: 'label' | 'item';
  key: string;
  label: string;
  icon?: typeof DshCheck;
  selected?: boolean;
  run?: () => void;
}

/** Grouping / ordering / archived-filter menu behind the header's sliders icon. */
export function WorkspaceViewMenu({
  anchor,
  value,
  onChange,
  onClose,
}: WorkspaceViewMenuProps) {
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

  const pick = (partial: Partial<WorkspaceViewOptions>): void => {
    onChange({ ...value, ...partial });
    onClose();
  };

  const entries: Entry[] = [
    { kind: 'label', key: 'group-label', label: t('chat.groupBy') },
    {
      kind: 'item', key: 'workspace', label: t('chat.groupBy.workspace'), icon: DshFolder,
      selected: value.groupBy === 'workspace', run: () => pick({ groupBy: 'workspace' }),
    },
    {
      kind: 'item', key: 'workspace-tree', label: t('chat.groupBy.workspaceTree'), icon: DshWorkspaceTree,
      selected: value.groupBy === 'workspace-tree', run: () => pick({ groupBy: 'workspace-tree' }),
    },
    {
      kind: 'item', key: 'flat', label: t('chat.groupBy.flat'), icon: DshFlatList,
      selected: value.groupBy === 'flat', run: () => pick({ groupBy: 'flat' }),
    },
    { kind: 'label', key: 'order-label', label: t('chat.orderBy') },
    {
      kind: 'item', key: 'manual', label: t('chat.orderBy.manual'), icon: DshChevronsUpDown,
      selected: value.orderBy === 'manual', run: () => pick({ orderBy: 'manual' }),
    },
    {
      kind: 'item', key: 'updated', label: t('chat.orderBy.updated'), icon: DshClock,
      selected: value.orderBy === 'updated', run: () => pick({ orderBy: 'updated' }),
    },
    { kind: 'label', key: 'filter-label', label: t('chat.filterBy') },
    {
      kind: 'item', key: 'hide-archived', label: t('chat.archived.hide'), icon: DshArchiveOff,
      selected: value.archivedFilter === 'default', run: () => pick({ archivedFilter: 'default' }),
    },
    {
      kind: 'item', key: 'show-archived', label: t('chat.archived.show'), icon: DshQueue,
      selected: value.archivedFilter === 'show', run: () => pick({ archivedFilter: 'show' }),
    },
    {
      kind: 'item', key: 'only-archived', label: t('chat.archived.only'), icon: DshArchiveCheck,
      selected: value.archivedFilter === 'only', run: () => pick({ archivedFilter: 'only' }),
    },
  ];

  return createPortal(
    <div
      ref={rootRef}
      role="menu"
      aria-label={t('chat.viewOptions')}
      style={{ left: anchor.left, top: anchor.top }}
      className="fixed z-[60] max-h-[calc(100vh-16px)] w-[204px] overflow-y-auto rounded-2xl bg-[rgba(248,249,250,0.58)] p-1 shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)] backdrop-blur-[40px] backdrop-saturate-150 dark:bg-[rgba(67,69,74,0.45)] dark:shadow-[0_0_0_0.5px_rgba(255,255,255,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)]"
    >
      {entries.map((entry) => (
        entry.kind === 'label' ? (
          <div
            key={entry.key}
            role="presentation"
            className="px-2 py-[3px] text-[11px] leading-4 text-[#81858C] dark:text-[#ADB2B8]"
          >
            {entry.label}
          </div>
        ) : (
          <button
            key={entry.key}
            type="button"
            role="menuitemradio"
            aria-checked={entry.selected === true}
            onClick={entry.run}
            className="flex min-h-[30px] w-full cursor-pointer items-center gap-1.5 rounded-[12px] px-2 py-1 text-left text-[13px] leading-5 text-[#0F1115] transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:text-[#F9FAFB] dark:hover:bg-white/[0.08]"
          >
            <span className="inline-flex size-3.5 shrink-0 items-center justify-center text-[#353638] dark:text-[#EBEEF2]">
              {entry.icon ? <entry.icon size={14} /> : null}
            </span>
            <span className="min-w-0 flex-1 truncate">{entry.label}</span>
            {entry.selected === true ? (
              <DshCheck size={14} className="shrink-0 text-[#0F1115] dark:text-[#F9FAFB]" />
            ) : null}
          </button>
        )
      ))}
    </div>,
    document.body,
  );
}

interface AddWorkspaceDialogProps {
  open: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onCreate: (name: string) => void;
}

/** Dialog behind the header's folder-plus button: names the workspace directory. */
export function AddWorkspaceDialog({
  open,
  busy,
  error,
  onClose,
  onCreate,
}: AddWorkspaceDialogProps) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const trimmed = name.trim();

  useEffect(() => {
    if (open) setName('');
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent className="w-[calc(100vw-2rem)] max-w-[440px] gap-4 rounded-2xl p-6">
        <DialogHeader>
          <DialogTitle className="text-base font-medium">
            {t('chat.addWorkspaceTitle')}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed === '' || busy) return;
            onCreate(trimmed);
          }}
        >
          <label className="mb-1.5 block text-[13px] leading-5 text-[#353638] dark:text-[#CFD3D6]">
            {t('chat.workspaceName')}
          </label>
          <Input
            autoFocus
            value={name}
            maxLength={64}
            disabled={busy}
            placeholder={t('chat.workspaceNamePlaceholder')}
            onChange={(event) => setName(event.target.value)}
            className="h-10"
          />
          <p className="mt-2 text-xs leading-5 text-[#81858C] dark:text-[#ADB2B8]">
            {t('chat.workspaceHint')}
          </p>
          {error !== null ? (
            <p className="mt-2 text-xs leading-5 text-destructive">{error}</p>
          ) : null}
          <div className="mt-4 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className={cn('h-9 rounded-xl px-4 font-normal')}
              disabled={busy}
              onClick={onClose}
            >
              {t('settings.cancel')}
            </Button>
            <Button
              type="submit"
              className="h-9 rounded-xl px-4 font-normal"
              disabled={busy || trimmed === ''}
            >
              {t('chat.createWorkspace')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}


interface WorkspaceRowMenuProps {
  workspace: Workspace;
  anchor: MenuAnchor;
  onClose: () => void;
  onRename: (workspace: Workspace) => void;
  onDelete: (workspace: Workspace) => void;
}

/** Row menu behind a workspace header's "…" button. */
export function WorkspaceRowMenu({
  workspace,
  anchor,
  onClose,
  onRename,
  onDelete,
}: WorkspaceRowMenuProps) {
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

  return createPortal(
    <div
      ref={rootRef}
      role="menu"
      aria-label={t('chat.moreActions')}
      style={{ left: anchor.left, top: anchor.top }}
      className="fixed z-[60] w-[168px] rounded-2xl bg-[rgba(248,249,250,0.58)] p-1 shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)] backdrop-blur-[40px] backdrop-saturate-150 dark:bg-[rgba(67,69,74,0.45)] dark:shadow-[0_0_0_0.5px_rgba(255,255,255,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)]"
    >
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onRename(workspace);
        }}
        className="flex min-h-[34px] w-full cursor-pointer items-center gap-1.5 rounded-[12px] px-2 py-1.5 text-left text-[13px] leading-5 text-[#0F1115] transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:text-[#F9FAFB] dark:hover:bg-white/[0.08]"
      >
        <span className="inline-flex size-3.5 shrink-0 items-center justify-center text-[#353638] dark:text-[#EBEEF2]">
          <DshEdit size={14} />
        </span>
        <span className="truncate">{t('chat.renameWorkspace')}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onDelete(workspace);
        }}
        className="flex min-h-[34px] w-full cursor-pointer items-center gap-1.5 rounded-[12px] px-2 py-1.5 text-left text-[13px] leading-5 text-[#E5484D] transition-colors hover:bg-[rgba(229,72,77,0.08)] dark:text-[#F2555A] dark:hover:bg-[rgba(242,85,90,0.14)]"
      >
        <span className="inline-flex size-3.5 shrink-0 items-center justify-center">
          <DshTrash size={14} />
        </span>
        <span className="truncate">{t('chat.deleteWorkspace')}</span>
      </button>
    </div>,
    document.body,
  );
}

interface RenameWorkspaceDialogProps {
  workspace: Workspace | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (name: string) => void;
}

/** Rename flow for a workspace row (directory is renamed on the server). */
export function RenameWorkspaceDialog({
  workspace,
  busy,
  error,
  onClose,
  onSave,
}: RenameWorkspaceDialogProps) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const trimmed = name.trim();

  useEffect(() => {
    if (workspace !== null) setName(workspace.name);
  }, [workspace]);

  return (
    <Dialog
      open={workspace !== null}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent className="w-[calc(100vw-2rem)] max-w-[440px] gap-4 rounded-2xl p-6">
        <DialogHeader>
          <DialogTitle className="text-base font-medium">
            {t('chat.renameWorkspaceTitle')}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed === '' || busy) return;
            onSave(trimmed);
          }}
        >
          <label className="mb-1.5 block text-[13px] leading-5 text-[#353638] dark:text-[#CFD3D6]">
            {t('chat.workspaceName')}
          </label>
          <Input
            autoFocus
            value={name}
            maxLength={64}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
            className="h-10"
          />
          {error !== null ? (
            <p className="mt-2 text-xs leading-5 text-destructive">{error}</p>
          ) : null}
          <div className="mt-4 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-9 rounded-xl px-4 font-normal"
              disabled={busy}
              onClick={onClose}
            >
              {t('settings.cancel')}
            </Button>
            <Button
              type="submit"
              className="h-9 rounded-xl px-4 font-normal"
              disabled={busy || trimmed === ''}
            >
              {t('settings.save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface DeleteWorkspaceDialogProps {
  workspace: Workspace | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

/** Destructive confirm for removing a workspace from the list (folder is kept). */
export function DeleteWorkspaceDialog({
  workspace,
  busy,
  onClose,
  onConfirm,
}: DeleteWorkspaceDialogProps) {
  const { t } = useI18n();
  return (
    <Dialog
      open={workspace !== null}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent className="w-[calc(100vw-2rem)] max-w-[440px] gap-4 rounded-2xl p-6">
        <DialogHeader>
          <DialogTitle className="text-base font-medium">
            {t('chat.deleteWorkspaceTitle')}
          </DialogTitle>
        </DialogHeader>
        <p className="text-[13px] leading-6 text-[#353638] dark:text-[#CFD3D6]">
          {t('chat.deleteWorkspaceDesc', { name: workspace?.name ?? '' })}
        </p>
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-9 rounded-xl px-4 font-normal"
            disabled={busy}
            onClick={onClose}
          >
            {t('settings.cancel')}
          </Button>
          <Button
            type="button"
            className="h-9 rounded-xl bg-[#E5484D] px-4 font-normal text-white hover:bg-[#D93A3F] dark:bg-[#F2555A] dark:text-[#0F1115] dark:hover:bg-[#E5484D]"
            disabled={busy}
            onClick={onConfirm}
          >
            {t('chat.delete')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}


interface WorkspacePickerMenuProps {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  anchor: MenuAnchor;
  onSelect: (workspace: Workspace) => void;
  onAdd: () => void;
  onClose: () => void;
}

/** Composer chip menu: pick the workspace a new conversation belongs to. */
export function WorkspacePickerMenu({
  workspaces,
  activeWorkspaceId,
  anchor,
  onSelect,
  onAdd,
  onClose,
}: WorkspacePickerMenuProps) {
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

  return createPortal(
    <div
      ref={rootRef}
      role="menu"
      aria-label={t('chat.chooseWorkspace')}
      style={{ left: anchor.left, top: anchor.top }}
      className="fixed z-[60] max-h-[calc(100vh-16px)] w-[204px] overflow-y-auto rounded-2xl bg-[rgba(248,249,250,0.58)] p-1 shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)] backdrop-blur-[40px] backdrop-saturate-150 dark:bg-[rgba(67,69,74,0.45)] dark:shadow-[0_0_0_0.5px_rgba(255,255,255,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)]"
    >
      {workspaces.map((workspace) => (
        <button
          key={workspace.id}
          type="button"
          role="menuitemradio"
          aria-checked={workspace.id === activeWorkspaceId}
          onClick={() => {
            onSelect(workspace);
            onClose();
          }}
          className="flex min-h-[34px] w-full cursor-pointer items-center gap-1.5 rounded-[12px] px-2 py-1.5 text-left text-[13px] leading-5 text-[#0F1115] transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:text-[#F9FAFB] dark:hover:bg-white/[0.08]"
        >
          <span className="inline-flex size-4 shrink-0 items-center justify-center text-[#81858C] dark:text-[#ADB2B8]">
            <DshFolder size={16} />
          </span>
          <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
          {workspace.id === activeWorkspaceId ? (
            <DshCheck size={14} className="shrink-0 text-[#0F1115] dark:text-[#F9FAFB]" />
          ) : null}
        </button>
      ))}
      <div className="my-1 h-px bg-black/[0.06] dark:bg-white/[0.08]" />
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onAdd();
          onClose();
        }}
        className="flex min-h-[34px] w-full cursor-pointer items-center gap-1.5 rounded-[12px] px-2 py-1.5 text-left text-[13px] leading-5 text-[#0F1115] transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:text-[#F9FAFB] dark:hover:bg-white/[0.08]"
      >
        <span className="inline-flex size-4 shrink-0 items-center justify-center text-[#81858C] dark:text-[#ADB2B8]">
          <DshProjectAdd size={16} />
        </span>
        <span className="truncate">{t('chat.addWorkspace')}</span>
      </button>
    </div>,
    document.body,
  );
}
