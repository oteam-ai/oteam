'use client';

import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  ChevronDown,
  Compass,
  Folder,
  Maximize2,
  Minimize2,
  PanelRight,
  Terminal,
  X,
} from 'lucide-react';
import type { TerminalShellOption } from '@oteam/shared';
import { extensionOf, tileStyle } from '@/components/chat/changed-files';
import { FilePreviewView, type PreviewTarget } from '@/components/chat/file-preview';
import { HomeBrowserPage } from '@/components/home/home-browser-page';
import { TerminalPanel } from '@/components/sidebar/terminal-panel';
import { api } from '@/lib/api';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

interface FilesTab {
  id: 'files';
  kind: 'files';
}

interface FileTab {
  id: string;
  kind: 'file';
  target: PreviewTarget;
}

interface TerminalTab {
  id: string;
  kind: 'terminal';
  title: string;
  shell: TerminalShellOption;
  workspaceId: string | null;
}

type SidebarTab = FilesTab | FileTab | TerminalTab;

export interface SidebarPreviewRequest {
  target: PreviewTarget;
  nonce: number;
}

function previewKey(target: PreviewTarget): string {
  return target.scope === 'home'
    ? `home:${target.path}`
    : `workspace:${target.workspaceId}:${target.path}`;
}

function TabIcon({ tab }: { tab: SidebarTab }) {
  if (tab.kind === 'files') {
    return (
      <Folder
        size={16}
        className="shrink-0 text-[#F5B83D]"
        fill="#F8C454"
        strokeWidth={1}
      />
    );
  }
  if (tab.kind === 'terminal') {
    return <Terminal size={15} className="shrink-0 text-[#4176E6] dark:text-[#7AAAFF]" strokeWidth={1.6} />;
  }
  const tile = tileStyle(extensionOf(tab.target.name));
  return (
    <span
      className={`grid size-[18px] shrink-0 place-items-center rounded-[5px] text-[7px] font-semibold ${tile.className}`}
    >
      {tile.label}
    </span>
  );
}

function TabTrailing({ children }: { children: ReactNode }) {
  return <span className="flex shrink-0 items-center">{children}</span>;
}

export function WorkspaceSidebar({
  open,
  width,
  expanded,
  onWidthChange,
  onToggleExpand,
  onClose,
  request,
  workspaceId,
  workspaceDir,
  workspaceOrder,
  onActiveFileChange,
}: {
  open: boolean;
  width: number;
  expanded: boolean;
  onWidthChange: (width: number) => void;
  onToggleExpand: () => void;
  onClose: () => void;
  request: SidebarPreviewRequest | null;
  workspaceId: string | null;
  workspaceDir: string | null;
  workspaceOrder: readonly string[];
  onActiveFileChange: (target: PreviewTarget | null) => void;
}) {
  const { t } = useI18n();
  const [tabs, setTabs] = useState<SidebarTab[]>([]);
  const [activeTabId, setActiveTabId] = useState('start');
  const [terminalMenuOpen, setTerminalMenuOpen] = useState(false);
  const [directRun, setDirectRun] = useState(false);
  const [shells, setShells] = useState<TerminalShellOption[] | null>(null);
  const [shellsLoading, setShellsLoading] = useState(true);
  const [shellsFailed, setShellsFailed] = useState(false);
  const tabCounter = useRef(0);
  const handledRequest = useRef(0);
  const lastFileTargetRef = useRef<PreviewTarget | null>(null);
  const terminalMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setShellsLoading(true);
    setShellsFailed(false);
    api
      .terminalShells()
      .then((response) => {
        if (cancelled) return;
        setDirectRun(response.direct);
        setShells(response.shells);
      })
      .catch(() => {
        if (!cancelled) {
          setShells([]);
          setShellsFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) setShellsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!terminalMenuOpen) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      if (terminalMenuRef.current?.contains(event.target as Node)) return;
      setTerminalMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setTerminalMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [terminalMenuOpen]);

  const openFileTab = useCallback(
    (target: PreviewTarget): void => {
      const key = previewKey(target);
      const existing = tabs.find(
        (tab): tab is FileTab => tab.kind === 'file' && previewKey(tab.target) === key,
      );
      lastFileTargetRef.current = target;
      if (existing !== undefined) {
        setActiveTabId(existing.id);
        return;
      }
      tabCounter.current += 1;
      const tab: FileTab = { id: `file-${tabCounter.current}`, kind: 'file', target };
      setTabs((previous) => [...previous, tab]);
      setActiveTabId(tab.id);
    },
    [tabs],
  );

  useEffect(() => {
    if (request === null || request.nonce === handledRequest.current) return;
    handledRequest.current = request.nonce;
    openFileTab(request.target);
  }, [request, openFileTab]);

  useEffect(() => {
    const active = tabs.find((tab) => tab.id === activeTabId);
    onActiveFileChange(active?.kind === 'file' ? active.target : null);
  }, [activeTabId, onActiveFileChange, tabs]);

  function openFilesTab(): void {
    const existing = tabs.find((tab): tab is FilesTab => tab.kind === 'files');
    if (existing !== undefined) {
      setActiveTabId(existing.id);
      return;
    }
    const tab: FilesTab = { id: 'files', kind: 'files' };
    setTabs((previous) => [...previous, tab]);
    setActiveTabId(tab.id);
  }

  function createTerminalTab(shell: TerminalShellOption): void {
    tabCounter.current += 1;
    const tab: TerminalTab = {
      id: `terminal-${tabCounter.current}`,
      kind: 'terminal',
      title: shell.name,
      shell,
      workspaceId,
    };
    setTabs((previous) => [...previous, tab]);
    setActiveTabId(tab.id);
    setTerminalMenuOpen(false);
  }

  function openNewTerminal(): void {
    if (directRun) {
      setTerminalMenuOpen((value) => !value);
      return;
    }
    const bash =
      shells?.find((shell) => shell.id === 'bash') ?? {
        id: 'bash',
        name: 'Bash',
        path: '/usr/bin/bash',
      };
    createTerminalTab(bash);
  }

  function activateTab(tab: SidebarTab): void {
    setActiveTabId(tab.id);
    if (tab.kind === 'file') lastFileTargetRef.current = tab.target;
  }

  function closeTab(id: string): void {
    const index = tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const next = tabs.filter((tab) => tab.id !== id);
    setTabs(next);
    if (activeTabId === id) {
      const fallback = next[index] ?? next[index - 1] ?? null;
      setActiveTabId(fallback === null ? 'start' : fallback.id);
    }
  }

  function beginResize(event: ReactPointerEvent<HTMLDivElement>): void {
    if (expanded || event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (move: PointerEvent): void => {
      onWidthChange(startWidth + (startX - move.clientX));
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function resizeByKeyboard(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (expanded || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    onWidthChange(width + (event.key === 'ArrowLeft' ? 24 : -24));
  }

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
  const activeFileTarget = activeTab?.kind === 'file' ? activeTab.target : lastFileTargetRef.current;
  const sidebarActionButtons = (
    <>
      <button
        type="button"
        onClick={onToggleExpand}
        aria-label={expanded ? t('chat.sidebar.restoreSidebar') : t('chat.sidebar.expandSidebar')}
        title={expanded ? t('chat.sidebar.restoreSidebar') : t('chat.sidebar.expandSidebar')}
        className="grid size-8 cursor-pointer place-items-center rounded-lg text-[#61666B] transition-colors hover:bg-black/5 dark:text-[#CFD3D6] dark:hover:bg-white/10"
      >
        {expanded ? (
          <Minimize2 size={16} strokeWidth={1.5} />
        ) : (
          <Maximize2 size={16} strokeWidth={1.5} />
        )}
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label={t('chat.preview.closeSidebar')}
        title={t('chat.preview.closeSidebar')}
        className="grid size-8 cursor-pointer place-items-center rounded-lg text-[#61666B] transition-colors hover:bg-black/5 dark:text-[#CFD3D6] dark:hover:bg-white/10"
      >
        <PanelRight size={17} strokeWidth={1.5} />
      </button>
    </>
  );

  return (
    <aside
      role="complementary"
      aria-label={t('chat.sidebar.title')}
      style={{ width }}
      className={cn(
        'fixed right-0 top-0 z-40 h-dvh max-w-full min-w-0 flex-col border-l bg-background',
        open ? 'flex' : 'hidden',
      )}
    >
      {!expanded ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t('chat.preview.resize')}
          tabIndex={0}
          onPointerDown={beginResize}
          onKeyDown={resizeByKeyboard}
          className="group/sidebar-resize absolute -left-2 top-0 z-10 flex h-full w-4 cursor-col-resize touch-none items-center justify-center outline-none focus-visible:outline-none"
        >
          <span className="h-12 w-[3px] rounded-full bg-black/15 opacity-0 transition-opacity group-hover/sidebar-resize:opacity-100 group-focus-visible/sidebar-resize:opacity-100 group-active/sidebar-resize:opacity-100 dark:bg-white/25" />
        </div>
      ) : null}

      {tabs.length === 0 ? (
        <header className="flex h-12 shrink-0 items-center justify-between px-3">
          <div className="flex items-center gap-2 text-[13px] text-[#353638] dark:text-[#CFD3D6]">
            <Compass size={16} strokeWidth={1.5} className="shrink-0" />
            <span>{t('chat.sidebar.start')}</span>
          </div>
          <div className="flex items-center gap-0.5">{sidebarActionButtons}</div>
        </header>
      ) : (
        <header className="flex h-12 shrink-0 items-center border-b border-black/[0.05] dark:border-white/[0.06]">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2">
            {tabs.map((tab, index) => {
              const active = tab.id === activeTabId;
              const label = tab.kind === 'files' ? t('chat.sidebar.files') : tab.kind === 'terminal' ? tab.title : tab.target.name;
              return (
                <Fragment key={tab.id}>
                  {index > 0 ? (
                    <span className="h-4 w-px shrink-0 bg-black/[0.08] dark:bg-white/[0.12]" />
                  ) : null}
                  <div
                    className={cn(
                      'group/tab flex h-8 shrink-0 items-center rounded-full transition-colors',
                      active
                        ? 'bg-[#F2F3F5] text-[#0F1115] dark:bg-[#2C2C2E] dark:text-[#F9FAFB]'
                        : 'text-[#61666B] hover:bg-black/[0.04] dark:text-[#CFD3D6] dark:hover:bg-white/[0.06]',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => activateTab(tab)}
                      title={label}
                      className="flex h-full min-w-0 cursor-pointer items-center gap-1.5 pl-2.5 pr-1 text-[13px]"
                    >
                      <TabIcon tab={tab} />
                      <span className="max-w-[150px] truncate">{label}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        closeTab(tab.id);
                      }}
                      aria-label={t('chat.sidebar.closeTab')}
                      title={t('chat.sidebar.closeTab')}
                      className={cn(
                        'mr-1 grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-[#81858C] transition-opacity hover:bg-black/10 hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:bg-white/10 dark:hover:text-[#F9FAFB]',
                        active ? 'opacity-70' : 'opacity-0 group-hover/tab:opacity-70 focus-visible:opacity-70',
                      )}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </Fragment>
              );
            })}
            <span className="h-4 w-px shrink-0 bg-black/[0.08] dark:bg-white/[0.12]" />
            <div
              className={cn(
                'flex h-8 shrink-0 items-center rounded-full transition-colors',
                activeTabId === 'start'
                  ? 'bg-[#F2F3F5] text-[#0F1115] dark:bg-[#2C2C2E] dark:text-[#F9FAFB]'
                  : 'text-[#61666B] hover:bg-black/[0.04] dark:text-[#CFD3D6] dark:hover:bg-white/[0.06]',
              )}
            >
              <button
                type="button"
                onClick={() => setActiveTabId('start')}
                className="flex h-full cursor-pointer items-center gap-1.5 pl-2.5 pr-1 text-[13px]"
              >
                <Compass size={15} strokeWidth={1.5} />
                <span>{t('chat.sidebar.start')}</span>
              </button>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose();
                }}
                aria-label={t('chat.preview.closeSidebar')}
                title={t('chat.preview.closeSidebar')}
                className="mr-1 grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-[#81858C] transition-colors hover:bg-black/10 hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:bg-white/10 dark:hover:text-[#F9FAFB]"
              >
                <X size={12} />
              </button>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5 border-l border-black/[0.05] pl-1 pr-1.5 dark:border-white/[0.06]">
            {sidebarActionButtons}
          </div>
        </header>
      )}

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {activeTabId === 'start' ? (
          <div className="absolute inset-0 flex flex-col overflow-y-auto">
            <div className="flex min-h-full flex-col items-center justify-center px-4 py-8">
              <Compass
                className="size-14 shrink-0 text-[#E3E5E8] dark:text-[#3A3A3C]"
                strokeWidth={1}
              />
              <div className="mt-9 flex w-full max-w-[420px] flex-col gap-3">
                <button
                  type="button"
                  onClick={openFilesTab}
                  className="flex w-full cursor-pointer items-center gap-4 rounded-2xl border border-black/[0.06] bg-background p-4 text-left shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:bg-[#F9FAFB] dark:border-white/[0.08] dark:hover:bg-[#252527]"
                >
                  <Folder
                    size={22}
                    className="shrink-0 text-[#F5B83D]"
                    fill="#F8C454"
                    strokeWidth={1}
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-[15px] font-medium leading-5 text-[#0F1115] dark:text-[#F9FAFB]">
                      {t('chat.sidebar.workspaceFiles')}
                    </span>
                    <span className="truncate text-[12px] leading-4 text-[#81858C] dark:text-[#ADB2B8]">
                      {t('chat.sidebar.workspaceFilesHint')}
                    </span>
                  </span>
                </button>

                <div ref={terminalMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={openNewTerminal}
                    aria-expanded={directRun ? terminalMenuOpen : undefined}
                    aria-haspopup={directRun ? 'menu' : undefined}
                    className="flex w-full cursor-pointer items-center gap-4 rounded-2xl border border-black/[0.06] bg-background p-4 text-left shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:bg-[#F9FAFB] dark:border-white/[0.08] dark:hover:bg-[#252527]"
                  >
                    <Terminal
                      size={22}
                      className="shrink-0 text-[#4176E6] dark:text-[#7AAAFF]"
                      strokeWidth={1.75}
                    />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-center gap-1 text-[15px] font-medium leading-5 text-[#0F1115] dark:text-[#F9FAFB]">
                        {t('chat.sidebar.newTerminal')}
                        {directRun ? (
                          <ChevronDown
                            size={14}
                            strokeWidth={1.5}
                            className={cn(
                              'text-[#81858C] transition-transform dark:text-[#ADB2B8]',
                              terminalMenuOpen && 'rotate-180',
                            )}
                          />
                        ) : null}
                      </span>
                      <span className="truncate text-[12px] leading-4 text-[#81858C] dark:text-[#ADB2B8]">
                        {t('chat.sidebar.newTerminalHint')}
                      </span>
                    </span>
                  </button>

                  {directRun && terminalMenuOpen ? (
                    <div
                      role="menu"
                      aria-label={t('chat.sidebar.newTerminal')}
                      className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-xl border border-black/[0.08] bg-background p-1 shadow-[0_8px_24px_rgba(0,0,0,0.10)] dark:border-white/[0.1]"
                    >
                      {shellsLoading ? (
                        <div className="px-3 py-2 text-[12px] text-[#81858C] dark:text-[#ADB2B8]">
                          {t('chat.sidebar.terminalLoading')}
                        </div>
                      ) : shellsFailed ? (
                        <div className="px-3 py-2 text-[12px] text-[#E5484D] dark:text-[#F2555A]">
                          {t('chat.sidebar.terminalFailed')}
                        </div>
                      ) : (shells ?? []).length === 0 ? (
                        <div className="px-3 py-2 text-[12px] text-[#81858C] dark:text-[#ADB2B8]">
                          {t('chat.sidebar.terminalEmpty')}
                        </div>
                      ) : (
                        (shells ?? []).map((shell) => (
                          <button
                            key={shell.id}
                            type="button"
                            role="menuitem"
                            onClick={() => createTerminalTab(shell)}
                            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-[#0F1115] transition-colors hover:bg-[#F2F3F5] dark:text-[#F9FAFB] dark:hover:bg-[#2C2C2E]"
                          >
                            <TabTrailing>
                              <Terminal size={15} strokeWidth={1.5} className="text-[#4176E6] dark:text-[#7AAAFF]" />
                            </TabTrailing>
                            <span className="shrink-0 font-medium">{shell.name}</span>
                            <span className="min-w-0 flex-1 truncate text-right text-[11px] text-[#81858C] dark:text-[#ADB2B8]">
                              {shell.path}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={cn(
              'min-h-0 min-w-0 flex-col overflow-hidden',
              activeTabId === tab.id ? 'absolute inset-0 flex' : 'hidden',
            )}
          >
            {tab.kind === 'files' ? (
              <HomeBrowserPage
                onExit={onClose}
                onPreview={openFileTab}
                preview={activeFileTarget}
                initialPath={workspaceDir}
                folderOrder={workspaceOrder}
                variant="panel"
                active={open && activeTabId === tab.id}
              />
            ) : tab.kind === 'file' ? (
              <FilePreviewView target={tab.target} />
            ) : (
              <TerminalPanel
                shell={tab.shell}
                workspaceId={tab.workspaceId}
                active={open && activeTabId === tab.id}
              />
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
