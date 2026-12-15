'use client';

import { useEffect, useState } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import type { WorkspaceDirEntry } from '@oteam/shared';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DshFolder } from '@/components/chat/dsh-icons';
import { extensionOf, tileStyle } from '@/components/chat/changed-files';
import { formatAttachmentSize } from '@/lib/attachments';
import { api } from '@/lib/api';
import { useI18n } from '@/i18n';
import type { PreviewTarget } from './file-preview';

/** Directory browser for a workspace: navigate folders, open files in the preview panel. */
export function WorkspaceBrowserDialog({
  workspaceId,
  onClose,
  onPreview,
}: {
  workspaceId: string | null;
  onClose: () => void;
  onPreview: (target: PreviewTarget) => void;
}) {
  const { t } = useI18n();
  const open = workspaceId !== null;
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<WorkspaceDirEntry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (open) setPath('');
  }, [open, workspaceId]);

  useEffect(() => {
    if (!open || workspaceId === null) return undefined;
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    api
      .workspaceDir(workspaceId, path)
      .then((listing) => {
        if (cancelled) return;
        setEntries(listing.entries);
        setTruncated(listing.truncated);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, workspaceId, path]);

  const segments = path === '' ? [] : path.split('/');

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="w-[calc(100vw-2rem)] max-w-[560px] gap-3 rounded-2xl p-5">
        <DialogHeader>
          <DialogTitle className="text-base font-medium">
            {t('chat.files.browseTitle')}
          </DialogTitle>
        </DialogHeader>

        <nav aria-label={t('chat.files.browseTitle')} className="flex min-w-0 flex-wrap items-center gap-1 text-[13px] leading-5">
          <button
            type="button"
            onClick={() => setPath('')}
            className={`cursor-pointer rounded-md px-1 py-0.5 transition-colors hover:bg-black/5 dark:hover:bg-white/10 ${
              segments.length === 0
                ? 'font-medium text-[#0F1115] dark:text-[#F9FAFB]'
                : 'text-[#4176E6] dark:text-[#7AAAFF]'
            }`}
          >
            {t('chat.files.root')}
          </button>
          {segments.map((segment, index) => {
            const target = segments.slice(0, index + 1).join('/');
            const isLast = index === segments.length - 1;
            return (
              <span key={target} className="flex min-w-0 items-center gap-1">
                <ChevronRight className="size-3 shrink-0 text-[#81858C] dark:text-[#ADB2B8]" />
                {isLast ? (
                  <span className="truncate font-medium text-[#0F1115] dark:text-[#F9FAFB]">
                    {segment}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPath(target)}
                    className="max-w-[160px] cursor-pointer truncate rounded-md px-1 py-0.5 text-[#4176E6] transition-colors hover:bg-black/5 dark:text-[#7AAAFF] dark:hover:bg-white/10"
                  >
                    {segment}
                  </button>
                )}
              </span>
            );
          })}
        </nav>

        <div className="max-h-[min(60vh,480px)] min-h-[120px] overflow-y-auto rounded-xl border border-black/[0.05] dark:border-white/[0.06]">
          {loading ? (
            <div className="flex h-[120px] items-center justify-center gap-2 text-sm text-[#81858C] dark:text-[#ADB2B8]">
              <Loader2 className="size-4 animate-spin" />
              {t('chat.preview.loading')}
            </div>
          ) : failed ? (
            <div className="flex h-[120px] items-center justify-center px-6 text-center text-sm text-[#81858C] dark:text-[#ADB2B8]">
              {t('chat.files.browseFailed')}
            </div>
          ) : entries.length === 0 ? (
            <div className="flex h-[120px] items-center justify-center px-6 text-center text-sm text-[#81858C] dark:text-[#ADB2B8]">
              {t('chat.files.emptyDir')}
            </div>
          ) : (
            <ul className="divide-y divide-black/[0.04] dark:divide-white/[0.05]">
              {entries.map((entry) =>
                entry.kind === 'dir' ? (
                  <li key={entry.path}>
                    <button
                      type="button"
                      onClick={() => setPath(entry.path)}
                      className="flex min-h-[42px] w-full cursor-pointer items-center gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-[#F1F3F5] dark:hover:bg-[#2C2C2E]"
                    >
                      <DshFolder size={16} className="shrink-0 text-[#81858C] dark:text-[#ADB2B8]" />
                      <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-[#0F1115] dark:text-[#F9FAFB]">
                        {entry.name}
                      </span>
                      <ChevronRight className="size-3.5 shrink-0 text-[#81858C] dark:text-[#ADB2B8]" />
                    </button>
                  </li>
                ) : (
                  <li key={entry.path}>
                    <button
                      type="button"
                      onClick={() => {
                        if (workspaceId === null) return;
                        onPreview({ scope: 'workspace', workspaceId, path: entry.path, name: entry.name });
                        onClose();
                      }}
                      title={entry.path}
                      className="flex min-h-[42px] w-full cursor-pointer items-center gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-[#F1F3F5] dark:hover:bg-[#2C2C2E]"
                    >
                      <span
                        className={`grid size-7 shrink-0 place-items-center rounded-lg text-[9px] font-semibold ${tileStyle(extensionOf(entry.name)).className}`}
                      >
                        {tileStyle(extensionOf(entry.name)).label}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-[#0F1115] dark:text-[#F9FAFB]">
                        {entry.name}
                      </span>
                      <span className="shrink-0 text-[12px] tabular-nums text-[#81858C] dark:text-[#ADB2B8]">
                        {formatAttachmentSize(entry.size)}
                      </span>
                    </button>
                  </li>
                ),
              )}
            </ul>
          )}
        </div>

        {truncated ? (
          <p className="text-[11px] leading-4 text-[#81858C] dark:text-[#ADB2B8]">
            {t('chat.files.truncated')}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}