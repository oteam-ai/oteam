'use client';

import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type {
  MarketSkillDetail,
  MarketSkillFile,
  MarketSource,
} from '@oteam/shared';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Folder,
  Globe,
  History,
  Loader2,
  ShieldAlert,
  User,
} from 'lucide-react';
import { Markdown } from '@/components/chat/markdown';
import { Button, buttonVariants } from '@/components/ui/button';
import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';
import { useI18n } from '@/i18n';
import type { Locale } from '@/i18n/messages';
import { cn } from '@/lib/utils';
import { SkillSourceBadge } from './skill-source-badge';
import { SkillsPageHeader } from './skills-page-header';
import {
  errorMessage,
  formatInstallCount,
} from './skills-format';

type DetailTab = 'overview' | 'files' | 'versions';

function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function formatVersionDate(iso: string | null, locale: Locale): string | null {
  if (iso === null) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

/** One node of the file tree built from the archive's flat path list. */
interface FileTreeNode {
  name: string;
  path: string;
  size: number | null;
  content: string | null;
  /** Present on directories (they always contain at least one entry). */
  children: FileTreeNode[];
}

/** Builds the tree; directories sort before files, both alphabetically. */
function buildFileTree(files: MarketSkillFile[]): FileTreeNode[] {
  const root: FileTreeNode = {
    name: '',
    path: '',
    size: null,
    content: null,
    children: [],
  };
  const dirs = new Map<string, FileTreeNode>([['', root]]);
  const ensureDir = (dirPath: string): FileTreeNode => {
    const existing = dirs.get(dirPath);
    if (existing !== undefined) return existing;
    const slash = dirPath.lastIndexOf('/');
    const parent = ensureDir(slash < 0 ? '' : dirPath.slice(0, slash));
    const node: FileTreeNode = {
      name: dirPath.slice(slash + 1),
      path: dirPath,
      size: null,
      content: null,
      children: [],
    };
    parent.children.push(node);
    dirs.set(dirPath, node);
    return node;
  };
  for (const file of files) {
    const slash = file.path.lastIndexOf('/');
    const parent = ensureDir(slash < 0 ? '' : file.path.slice(0, slash));
    parent.children.push({
      name: file.path.slice(slash + 1),
      path: file.path,
      size: file.size,
      content: file.content,
      children: [],
    });
  }
  const sortTree = (nodes: FileTreeNode[]): void => {
    nodes.sort(
      (left, right) =>
        (left.children.length > 0 ? 0 : 1) -
          (right.children.length > 0 ? 0 : 1) ||
        left.name.localeCompare(right.name),
    );
    for (const node of nodes) sortTree(node.children);
  };
  sortTree(root.children);
  return root.children;
}

interface FileTreeRowProps {
  node: FileTreeNode;
  depth: number;
  expanded: ReadonlySet<string>;
  onToggle: (path: string) => void;
  onSelect: (file: MarketSkillFile) => void;
}

/** One directory (expandable) or file (opens the preview) row. */
function FileTreeRow({
  node,
  depth,
  expanded,
  onToggle,
  onSelect,
}: FileTreeRowProps): ReactElement {
  const indent = { paddingLeft: `${depth * 16 + 14}px` };
  if (node.children.length > 0) {
    const isOpen = expanded.has(node.path);
    return (
      <li>
        <button
          type="button"
          className="flex w-full items-center gap-2 py-2 pr-4 text-left transition-colors hover:bg-muted/50"
          style={indent}
          onClick={() => onToggle(node.path)}
        >
          {isOpen ? (
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          <Folder className="size-4 shrink-0 text-blue-500" aria-hidden="true" />
          <span className="min-w-0 truncate text-sm">{node.name}</span>
        </button>
        {isOpen ? (
          <ul>
            {node.children.map((child) => (
              <FileTreeRow
                key={child.path}
                node={child}
                depth={depth + 1}
                expanded={expanded}
                onToggle={onToggle}
                onSelect={onSelect}
              />
            ))}
          </ul>
        ) : null}
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        className="flex w-full items-center gap-2 py-2 pr-4 text-left transition-colors hover:bg-muted/50"
        style={indent}
        onClick={() =>
          onSelect({ path: node.path, size: node.size, content: node.content })
        }
      >
        <span className="size-3.5 shrink-0" aria-hidden="true" />
        <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-sm">{node.name}</span>
        {node.size !== null ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            {formatFileSize(node.size)}
          </span>
        ) : null}
      </button>
    </li>
  );
}

export interface MarketSkillDetailPageProps {
  source: MarketSource | null;
  skillRef: string | null;
}

/** /skills/{source}/{ref} — remote market skill detail. */
export function MarketSkillDetailPage({
  source,
  skillRef,
}: MarketSkillDetailPageProps): ReactElement {
  const router = useRouter();
  const { t, locale } = useI18n();
  const [ready, setReady] = useState(false);
  const [detail, setDetail] = useState<MarketSkillDetail | null>(null);
  const [tab, setTab] = useState<DetailTab>('overview');
  const [expandedDirs, setExpandedDirs] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [selectedFile, setSelectedFile] = useState<MarketSkillFile | null>(null);
  const [copied, setCopied] = useState(false);
  const [downloadingVersion, setDownloadingVersion] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nonce, setNonce] = useState(0);
  const [installedId, setInstalledId] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState('');
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/login');
      return;
    }
    setReady(true);
  }, [router]);

  useEffect(() => {
    if (detail !== null) document.title = `${detail.name} - oteam`;
  }, [detail]);

  const load = useCallback((): (() => void) => {
    if (source === null || skillRef === null) {
      setLoading(false);
      setError('');
      return () => {};
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .skillMarketDetail(source, skillRef)
      .then((result) => {
        if (cancelled) return;
        setDetail(result);
        setTab('overview');
        setInstalledId(result.localSkillId);
      })
      .catch(() => {
        if (!cancelled) setError(t('skills.page.loadFailed'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [source, skillRef, t]);

  useEffect(() => {
    if (!ready) return;
    const cleanup = load();
    return cleanup;
  }, [ready, load, nonce]);

  async function install(): Promise<void> {
    if (source === null || skillRef === null || installing) return;
    setInstalling(true);
    setInstallError('');
    try {
      const skill = await api.installMarketSkill(source, skillRef);
      setInstalledId(skill.id);
      setInstalled(true);
    } catch (err) {
      setInstallError(errorMessage(err, t('skills.installFailed')));
    } finally {
      setInstalling(false);
    }
  }

  const fileTree = useMemo(
    () =>
      detail === null || detail.files === null
        ? []
        : buildFileTree(detail.files),
    [detail],
  );

  // Reset the file view whenever a different skill loads: top-level folders
  // start expanded, deeper ones collapsed.
  useEffect(() => {
    setSelectedFile(null);
    setExpandedDirs(
      new Set(
        fileTree
          .filter((node) => node.children.length > 0)
          .map((node) => node.path),
      ),
    );
  }, [fileTree]);

  function toggleDir(path: string): void {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }

  async function copyFileContent(): Promise<void> {    if (selectedFile === null || selectedFile.content === null) return;
    // The async clipboard API can reject when the document has no focus
    // permission (e.g. plain http); the legacy path covers those cases.
    let ok = false;
    try {
      await navigator.clipboard.writeText(selectedFile.content);
      ok = true;
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = selectedFile.content;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      ok = document.execCommand('copy');
      textarea.remove();
    }
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  async function downloadVersion(version: string): Promise<void> {
    if (source === null || skillRef === null) return;
    if (downloadingVersion !== null) return;
    setDownloadingVersion(version);
    setDownloadError('');
    try {
      await api.downloadMarketSkill(source, skillRef, version);
    } catch (err) {
      setDownloadError(errorMessage(err, t('skills.versions.downloadFailed')));
    } finally {
      setDownloadingVersion(null);
    }
  }

  const installs = detail === null ? null : formatInstallCount(detail.installs);
  const invalidLink = source === null || skillRef === null;

  return (
    <div className="min-h-dvh bg-background">
      <SkillsPageHeader
        right={null}
        backHref="/skills?tab=market"
        backLabel={t('skills.page.backToList')}
      />
      <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-5 sm:px-6 sm:pt-6">
        {!ready || loading ? (
          <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('skills.loading')}
          </div>
        ) : invalidLink ? (
          <div className="rounded-2xl border border-dashed px-6 py-16 text-center">
            <p className="text-sm text-muted-foreground">
              {t('skills.page.invalidLink')}
            </p>
            <Link
              href="/skills?tab=market"
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mt-4')}
            >
              {t('skills.page.backToList')}
            </Link>
          </div>
        ) : error !== '' ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-16 text-center">
            <p className="text-sm text-destructive">{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setNonce((value) => value + 1)}
            >
              {t('skills.retry')}
            </Button>
          </div>
        ) : detail !== null ? (
          <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-10">
            <div className="min-w-0 lg:col-start-1 lg:row-start-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-semibold sm:text-2xl">{detail.name}</h1>
                <SkillSourceBadge source={detail.source} />
              </div>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                {detail.description}
              </p>
              {detail.tags.length > 0 || detail.version !== null ? (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {detail.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border bg-muted/50 px-2.5 py-0.5 text-[11px] text-muted-foreground"
                    >
                      {tag}
                    </span>
                  ))}
                  {detail.version !== null ? (
                    <span className="rounded-full border bg-muted/50 px-2.5 py-0.5 text-[11px] text-muted-foreground">
                      v{detail.version}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>

            <aside className="flex flex-col gap-4 lg:col-start-2 lg:row-span-2 lg:self-start lg:sticky lg:top-2">
              <section className="rounded-2xl border bg-card p-5">
                {installedId !== null ? (
                  <Link
                    href={`/skills/mine/${encodeURIComponent(installedId)}`}
                    className={cn(buttonVariants({ size: 'sm' }), 'w-full justify-center gap-1.5')}
                  >
                    <Check className="size-3.5" />
                    {t('skills.installed')}
                  </Link>
                ) : (
                  <Button
                    type="button"
                    className="w-full justify-center gap-2"
                    disabled={installing}
                    onClick={() => void install()}
                  >
                    {installing ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Download className="size-4" />
                    )}
                    {installing ? t('skills.installing') : t('skills.install')}
                  </Button>
                )}
                {installed ? (
                  <p className="mt-2 text-center text-[11px] text-green-600 dark:text-green-400">
                    {t('skills.installSuccess')}
                  </p>
                ) : null}
                {installError !== '' ? (
                  <p className="mt-2 text-center text-[11px] text-destructive">
                    {installError}
                  </p>
                ) : null}

                <div className="mt-4 space-y-2 text-xs text-muted-foreground">
                  {detail.author !== null ? (
                    <div className="flex items-center gap-2">
                      <User className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="shrink-0">{t('skills.market.author')}</span>
                      <span className="min-w-0 truncate">{detail.author}</span>
                    </div>
                  ) : null}
                  {installs !== null ? (
                    <div className="flex items-center gap-2">
                      <Download className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('skills.market.installs', { count: installs })}</span>
                    </div>
                  ) : null}
                  {detail.homepage !== null ? (
                    <div className="flex items-center gap-2">
                      <Globe className="size-3.5 shrink-0" aria-hidden="true" />
                      <a
                        href={detail.homepage}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline underline-offset-2 hover:text-foreground"
                      >
                        {t('skills.market.homepage')}
                      </a>
                    </div>
                  ) : null}
                </div>
              </section>

              <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                <span>{t('skills.warning')}</span>
              </div>
            </aside>

            <section className="min-w-0 lg:col-start-1 lg:row-start-2">
              <div className="flex items-center gap-5 border-b">
                <button
                  type="button"
                  className={cn(
                    'relative -mb-px border-b-2 pb-2 pt-1 text-sm font-medium transition-colors',
                    tab === 'overview'
                      ? 'border-foreground text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                  onClick={() => setTab('overview')}
                >
                  {t('skills.tab.overview')}
                </button>
                {detail.files !== null ? (
                  <button
                    type="button"
                    className={cn(
                      'relative -mb-px border-b-2 pb-2 pt-1 text-sm font-medium transition-colors',
                      tab === 'files'
                        ? 'border-foreground text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    )}
                    onClick={() => setTab('files')}
                  >
                    {t('skills.tab.files')}
                  </button>
                ) : null}
                {detail.versions !== null ? (
                  <button
                    type="button"
                    className={cn(
                      'relative -mb-px border-b-2 pb-2 pt-1 text-sm font-medium transition-colors',
                      tab === 'versions'
                        ? 'border-foreground text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    )}
                    onClick={() => setTab('versions')}
                  >
                    {t('skills.tab.versions')}
                  </button>
                ) : null}
              </div>

              {tab === 'overview' ? (
                <div className="pt-5">
                  <Markdown content={detail.instructions} className="text-sm" />
                </div>
              ) : tab === 'files' ? (
                detail.files !== null && detail.files.length > 0 ? (
                  selectedFile !== null ? (
                    <div className="mt-4">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <button
                          type="button"
                          className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
                          onClick={() => setSelectedFile(null)}
                        >
                          <ArrowLeft className="size-4" aria-hidden="true" />
                          {t('skills.files.backToTree')}
                        </button>
                        <span className="min-w-0 flex-1 truncate font-mono text-sm text-muted-foreground">
                          {selectedFile.path}
                        </span>
                        {selectedFile.size !== null ? (
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {formatFileSize(selectedFile.size)}
                          </span>
                        ) : null}
                      </div>
                      {selectedFile.content !== null ? (
                        <div className="relative mt-3 rounded-2xl border bg-card">
                          <button
                            type="button"
                            className="absolute right-3 top-3 z-10 flex items-center gap-1 rounded-md border bg-background px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                            onClick={() => void copyFileContent()}
                          >
                            {copied ? (
                              <Check className="size-3.5" aria-hidden="true" />
                            ) : (
                              <Copy className="size-3.5" aria-hidden="true" />
                            )}
                            {copied
                              ? t('skills.files.copied')
                              : t('skills.files.copy')}
                          </button>
                          <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words p-4 pr-24 font-mono text-xs leading-relaxed">
                            {selectedFile.content}
                          </pre>
                        </div>
                      ) : (
                        <p className="mt-3 rounded-2xl border border-dashed px-6 py-12 text-center text-sm text-muted-foreground">
                          {t('skills.files.noPreview')}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="mt-4 overflow-hidden rounded-2xl border bg-card">
                      <p className="border-b px-4 py-2.5 text-xs text-muted-foreground">
                        {t('skills.files.total', { count: detail.files.length })}
                      </p>
                      <ul>
                        {fileTree.map((node) => (
                          <FileTreeRow
                            key={node.path}
                            node={node}
                            depth={0}
                            expanded={expandedDirs}
                            onToggle={toggleDir}
                            onSelect={setSelectedFile}
                          />
                        ))}
                      </ul>
                    </div>
                  )
                ) : (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    {t('skills.files.empty')}
                  </p>
                )
              ) : detail.versions !== null && detail.versions.length > 0 ? (
                <div className="mt-4 space-y-3">
                  {downloadError !== '' ? (
                    <p className="text-xs text-destructive">{downloadError}</p>
                  ) : null}
                  {detail.versions.map((version) => (
                    <li
                      key={`${version.version}-${version.createdAt ?? ''}`}
                      className="flex items-start gap-3 rounded-2xl border bg-card p-4"
                    >
                      <History
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full border px-2 py-0.5 font-mono text-xs text-foreground">
                            v{version.version}
                          </span>
                          {version.latest ? (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                              {t('skills.versions.current')}
                            </span>
                          ) : null}
                          {formatVersionDate(version.createdAt, locale) !== null ? (
                            <span className="text-xs text-muted-foreground">
                              {formatVersionDate(version.createdAt, locale)}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1.5 text-sm text-muted-foreground">
                          {version.changelog ?? t('skills.versions.noChangelog')}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0"
                        disabled={downloadingVersion !== null}
                        onClick={() => void downloadVersion(version.version)}
                      >
                        {downloadingVersion === version.version ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Download className="size-4" />
                        )}
                        {t('skills.versions.download')}
                      </Button>
                    </li>
                  ))}
                </div>
              ) : (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  {t('skills.versions.empty')}
                </p>
              )}
            </section>
          </div>
        ) : null}
      </main>
    </div>
  );
}
