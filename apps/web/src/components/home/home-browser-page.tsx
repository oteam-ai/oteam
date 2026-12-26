'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Loader2, Search, X } from 'lucide-react';
import type { WorkspaceDirEntry } from '@oteam/shared';
import { DshFolder } from '@/components/chat/dsh-icons';
import { extensionOf, tileStyle } from '@/components/chat/changed-files';
import { SkillsPageHeader } from '@/components/skills/skills-page-header';
import { formatAttachmentSize } from '@/lib/attachments';
import { api } from '@/lib/api';
import { useI18n } from '@/i18n';
import { isImageFileName, type PreviewTarget } from '@/components/chat/file-preview';

function formatModifiedTime(mtimeMs: number): string {
  if (!Number.isFinite(mtimeMs) || mtimeMs <= 0) return '';
  const date = new Date(mtimeMs);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Two-pane page for the user's home (`$OTEAM_USER_HOME`): top-level
 * directories stay pinned on the left; files and folders of the selected
 * branch open on the right.
 */
export function HomeBrowserPage({
  onExit,
  onPreview,
  preview,
  initialPath = null,
  folderOrder = [],
  variant = 'page',
  active = true,
}: {
  onExit: () => void;
  onPreview: (target: PreviewTarget) => void;
  preview: PreviewTarget | null;
  initialPath?: string | null;
  folderOrder?: readonly string[];
  variant?: 'page' | 'panel';
  active?: boolean;
}) {
  const { t } = useI18n();
  const embedded = variant === 'panel';
  const listRef = useRef<HTMLDivElement>(null);
  const [folders, setFolders] = useState<WorkspaceDirEntry[]>([]);
  const [foldersLoading, setFoldersLoading] = useState(true);
  const [foldersFailed, setFoldersFailed] = useState(false);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<WorkspaceDirEntry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    setFoldersLoading(true);
    setFoldersFailed(false);
    api
      .homeDir('')
      .then((listing) => {
        if (cancelled) return;
        const orderIndex = new Map(folderOrder.map((name, index) => [name, index]));
        const dirs = listing.entries
          .filter((entry) => entry.kind === 'dir')
          .sort((left, right) => {
            const hiddenLeft = left.name.startsWith('.') ? 1 : 0;
            const hiddenRight = right.name.startsWith('.') ? 1 : 0;
            if (hiddenLeft !== hiddenRight) return hiddenLeft - hiddenRight;
            if (hiddenLeft === 1) return left.name.localeCompare(right.name);
            const leftRank = orderIndex.get(left.name);
            const rightRank = orderIndex.get(right.name);
            if (leftRank !== undefined && rightRank !== undefined) return leftRank - rightRank;
            if (leftRank !== undefined) return -1;
            if (rightRank !== undefined) return 1;
            return (
              (left.createdAtMs ?? left.mtimeMs) - (right.createdAtMs ?? right.mtimeMs) ||
              left.name.localeCompare(right.name)
            );
          });
        setFolders(dirs);
        const requested = (initialPath ?? '')
          .replace(/\\/g, '/')
          .replace(/^\/+|\/+$/g, '');
        let nextFolder: string | null = null;
        let nextPath = '';
        if (requested !== '') {
          const [top, ...rest] = requested.split('/').filter(Boolean);
          if (top !== undefined && dirs.some((dir) => dir.path === top)) {
            nextFolder = top;
            nextPath = [top, ...rest].join('/');
          }
        }
        if (nextFolder === null) {
          nextFolder = dirs[0]?.path ?? null;
          nextPath = nextFolder ?? '';
        }
        setSelectedFolder(nextFolder);
        if (nextFolder !== null) {
          setLoading(true);
          setPath(nextPath);
        } else {
          setPath('');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFolders([]);
          setFoldersFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) setFoldersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialPath, folderOrder]);

  useEffect(() => {
    if (path === '') return undefined;
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    api
      .homeDir(path)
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
  }, [path]);

  useEffect(() => {
    if (embedded) return;
    document.title = `${t('chat.home.browseTitle')} - oteam`;
  }, [embedded, t]);

  useEffect(() => {
    setFilterQuery('');
  }, [path]);

  function goTo(nextPath: string): void {
    if (nextPath === path) return;
    setLoading(true);
    setPath(nextPath);
  }

  function openFolder(folderPath: string): void {
    setSelectedFolder(folderPath);
    goTo(folderPath);
  }

  const segments = path === '' ? [] : path.split('/');
  const pending = foldersLoading || loading;
  const normalizedQuery = filterQuery.trim().toLowerCase();
  const visibleEntries = useMemo(
    () =>
      normalizedQuery === ''
        ? entries
        : entries.filter((entry) => entry.name.toLowerCase().includes(normalizedQuery)),
    [entries, normalizedQuery],
  );
  const files = useMemo(
    () => visibleEntries.filter((entry) => entry.kind === 'file'),
    [visibleEntries],
  );
  const images = useMemo(
    () => files.filter((entry) => isImageFileName(entry.name)),
    [files],
  );
  const selectedPath = preview !== null && preview.scope === 'home' ? preview.path : null;
  const selectedFileIndex =
    selectedPath === null ? -1 : files.findIndex((entry) => entry.path === selectedPath);
  const selectedImageIndex =
    selectedPath === null ? -1 : images.findIndex((entry) => entry.path === selectedPath);
  const previewIsImage =
    preview !== null && preview.scope === 'home' && isImageFileName(preview.name);

  useEffect(() => {
    if (selectedPath === null) return;
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-entry-path="${CSS.escape(selectedPath)}"]`,
    );
    row?.scrollIntoView({ block: 'nearest' });
  }, [selectedPath, entries]);

  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target !== null &&
        (target.isContentEditable ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          (typeof target.closest === 'function' && target.closest('[role="separator"]') !== null))
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"], [role="menu"]') !== null) return;

      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        if (selectedFileIndex < 0) return;
        const nextIndex = selectedFileIndex + (event.key === 'ArrowDown' ? 1 : -1);
        event.preventDefault();
        if (nextIndex < 0 || nextIndex >= files.length) return;
        const next = files[nextIndex];
        onPreview({ scope: 'home', path: next.path, name: next.name });
        return;
      }

      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (!previewIsImage || selectedImageIndex < 0) return;
        const nextIndex = selectedImageIndex + (event.key === 'ArrowRight' ? 1 : -1);
        event.preventDefault();
        if (nextIndex < 0 || nextIndex >= images.length) return;
        const next = images[nextIndex];
        onPreview({ scope: 'home', path: next.path, name: next.name });
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [active, files, images, previewIsImage, onPreview, selectedFileIndex, selectedImageIndex]);

  return (
    <div className={`${embedded ? 'flex h-full min-h-0 flex-col bg-background' : 'flex h-dvh min-h-0 flex-col bg-background'}`}>
      {embedded ? null : (
        <SkillsPageHeader
          title={t('chat.home.browseTitle')}
          backLabel={t('chat.home.backToChat')}
          onBack={onExit}
          right={null}
        />
      )}

      <div className={embedded ? 'flex min-h-0 flex-1 flex-col p-2' : 'mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-4 py-4 sm:px-6 sm:py-5'}>
        <div className="flex min-h-0 flex-1 overflow-hidden rounded-2xl border border-black/[0.06] dark:border-white/[0.08]">
          <aside className={`${embedded ? 'w-[112px]' : 'w-[150px] sm:w-[200px]'} shrink-0 overflow-y-auto border-r border-black/[0.05] dark:border-white/[0.06]`}>
            {foldersLoading && folders.length === 0 ? (
              <div className="flex h-full items-center justify-center gap-2 text-sm text-[#81858C] dark:text-[#ADB2B8]">
                <Loader2 className="size-4 animate-spin" />
              </div>
            ) : foldersFailed ? (
              <div className="flex h-full items-center justify-center px-4 text-center text-sm text-[#81858C] dark:text-[#ADB2B8]">
                {t('chat.files.browseFailed')}
              </div>
            ) : folders.length === 0 ? (
              <div className="flex h-full items-center justify-center px-4 text-center text-sm text-[#81858C] dark:text-[#ADB2B8]">
                {t('chat.files.emptyDir')}
              </div>
            ) : (
              <ul className="py-2">
                {folders.map((folder) => {
                  const active = folder.path === selectedFolder;
                  return (
                    <li key={folder.path}>
                      <button
                        type="button"
                        onClick={() => openFolder(folder.path)}
                        title={folder.path}
                        className={`flex min-h-[38px] w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-[13px] leading-5 transition-colors ${
                          active
                            ? 'bg-[#F1F3F5] font-medium text-[#0F1115] dark:bg-[#2C2C2E] dark:text-[#F9FAFB]'
                            : 'text-[#353638] hover:bg-[#F7F8F9] dark:text-[#CFD3D6] dark:hover:bg-[#252527]'
                        }`}
                      >
                        <DshFolder
                          size={16}
                          className={`shrink-0 ${
                            active
                              ? 'text-[#4176E6] dark:text-[#7AAAFF]'
                              : 'text-[#81858C] dark:text-[#ADB2B8]'
                          }`}
                        />
                        <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>

          <section className="flex min-w-0 flex-1 flex-col">
            {segments.length > 0 ? (
              <nav
                aria-label={t('chat.home.browseTitle')}
                className="flex min-h-[40px] shrink-0 flex-wrap items-center gap-1 border-b border-black/[0.05] px-4 py-2 text-[12px] leading-4 dark:border-white/[0.06]"
              >
                {segments.map((segment, index) => {
                  const target = segments.slice(0, index + 1).join('/');
                  const isLast = index === segments.length - 1;
                  return (
                    <span key={target} className="flex min-w-0 items-center gap-1">
                      {index > 0 ? (
                        <ChevronRight className="size-3 shrink-0 text-[#81858C] dark:text-[#ADB2B8]" />
                      ) : null}
                      {isLast ? (
                        <span className="truncate font-medium text-[#0F1115] dark:text-[#F9FAFB]">
                          {segment}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => goTo(target)}
                          className="max-w-[160px] cursor-pointer truncate rounded-md px-1 py-0.5 text-[#4176E6] transition-colors hover:bg-black/5 dark:text-[#7AAAFF] dark:hover:bg-white/10"
                        >
                          {segment}
                        </button>
                      )}
                    </span>
                  );
                })}
              </nav>
            ) : null}

            <div className="flex h-9 shrink-0 items-center gap-2 border-b border-black/[0.05] px-3 dark:border-white/[0.06]">
              <Search className="size-3.5 shrink-0 text-[#81858C] dark:text-[#ADB2B8]" />
              <input
                type="text"
                value={filterQuery}
                onChange={(event) => setFilterQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape') return;
                  event.stopPropagation();
                  setFilterQuery('');
                }}
                placeholder={t('chat.files.filterPlaceholder')}
                aria-label={t('chat.files.filterPlaceholder')}
                className="min-w-0 flex-1 bg-transparent text-[12px] leading-4 text-[#0F1115] outline-none placeholder:text-[#ADB2B8] dark:text-[#F9FAFB] dark:placeholder:text-[#81858C]"
              />
              {filterQuery !== '' ? (
                <button
                  type="button"
                  onClick={() => setFilterQuery('')}
                  aria-label={t('chat.clearSearch')}
                  title={t('chat.clearSearch')}
                  className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-[#81858C] transition-colors hover:bg-black/5 hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:bg-white/10 dark:hover:text-[#F9FAFB]"
                >
                  <X className="size-3" />
                </button>
              ) : null}
            </div>

            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
              {pending ? (
                <div className="flex h-full min-h-[160px] items-center justify-center gap-2 text-sm text-[#81858C] dark:text-[#ADB2B8]">
                  <Loader2 className="size-4 animate-spin" />
                  {t('chat.preview.loading')}
                </div>
              ) : foldersFailed || failed ? (
                <div className="flex h-full min-h-[160px] items-center justify-center px-6 text-center text-sm text-[#81858C] dark:text-[#ADB2B8]">
                  {t('chat.files.browseFailed')}
                </div>
              ) : selectedFolder === null ? (
                <div className="flex h-full min-h-[160px] items-center justify-center px-6 text-center text-sm text-[#81858C] dark:text-[#ADB2B8]">
                  {t('chat.home.selectFolder')}
                </div>
              ) : entries.length === 0 ? (
                <div className="flex h-full min-h-[160px] items-center justify-center px-6 text-center text-sm text-[#81858C] dark:text-[#ADB2B8]">
                  {t('chat.files.emptyDir')}
                </div>
              ) : visibleEntries.length === 0 ? (
                <div className="flex h-full min-h-[160px] items-center justify-center px-6 text-center text-sm text-[#81858C] dark:text-[#ADB2B8]">
                  {t('chat.files.noMatches')}
                </div>
              ) : (
                <ul className="divide-y divide-black/[0.04] dark:divide-white/[0.05]">
                  {visibleEntries.map((entry) =>
                    entry.kind === 'dir' ? (
                      <li key={entry.path}>
                        <button
                          type="button"
                          onClick={() => goTo(entry.path)}
                          className="flex min-h-[44px] w-full cursor-pointer items-center gap-2.5 px-4 py-2 text-left transition-colors hover:bg-[#F1F3F5] dark:hover:bg-[#2C2C2E]"
                        >
                          <DshFolder size={16} className="shrink-0 text-[#81858C] dark:text-[#ADB2B8]" />
                          <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-[#0F1115] dark:text-[#F9FAFB]">
                            {entry.name}
                          </span>
                          <span className="shrink-0 whitespace-nowrap text-[12px] tabular-nums text-[#81858C] dark:text-[#ADB2B8]">
                            {formatModifiedTime(entry.mtimeMs)}
                          </span>
                          <ChevronRight className="size-3.5 shrink-0 text-[#81858C] dark:text-[#ADB2B8]" />
                        </button>
                      </li>
                    ) : (
                      <li key={entry.path}>
                        <button
                          type="button"
                          data-entry-path={entry.path}
                          aria-current={selectedPath === entry.path ? 'true' : undefined}
                          onClick={() => onPreview({ scope: 'home', path: entry.path, name: entry.name })}
                          title={entry.path}
                          className={`flex min-h-[44px] w-full cursor-pointer items-center gap-2.5 px-4 py-2 text-left transition-colors ${
                            selectedPath === entry.path
                              ? 'bg-[#EDF3FE] dark:bg-[#273449]'
                              : 'hover:bg-[#F1F3F5] dark:hover:bg-[#2C2C2E]'
                          }`}
                        >
                          <span
                            className={`grid size-7 shrink-0 place-items-center rounded-lg text-[9px] font-semibold ${tileStyle(extensionOf(entry.name)).className}`}
                          >
                            {tileStyle(extensionOf(entry.name)).label}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-[#0F1115] dark:text-[#F9FAFB]">
                            {entry.name}
                          </span>
                          <span className="shrink-0 whitespace-nowrap text-[12px] tabular-nums text-[#81858C] dark:text-[#ADB2B8]">
                            {formatModifiedTime(entry.mtimeMs)}
                          </span>
                          {embedded ? null : (
                            <span className="w-16 shrink-0 text-right text-[12px] tabular-nums text-[#81858C] dark:text-[#ADB2B8]">
                              {formatAttachmentSize(entry.size)}
                            </span>
                          )}
                        </button>
                      </li>
                    ),
                  )}
                </ul>
              )}
            </div>
          </section>
        </div>

        {truncated ? (
          <p className="mt-2 text-[11px] leading-4 text-[#81858C] dark:text-[#ADB2B8]">
            {t('chat.files.truncated')}
          </p>
        ) : null}
      </div>
    </div>
  );
}
