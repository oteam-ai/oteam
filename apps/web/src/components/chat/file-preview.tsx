'use client';

import { useEffect, useState } from 'react';
import { Download, ExternalLink, Loader2 } from 'lucide-react';
import { browserApiBase } from '@/lib/api-base';
import { getToken } from '@/lib/auth';
import { Markdown } from '@/components/chat/markdown';
import { CodePreview, CODE_EXTENSIONS } from '@/components/chat/code-preview';
import { useI18n } from '@/i18n';

/** One workspace or user-home file opened in the sidebar preview. */
export type PreviewTarget =
  | { scope: 'workspace'; workspaceId: string; path: string; name: string }
  | { scope: 'home'; path: string; name: string };

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico']);
const OFFICE_EXTENSIONS = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf']);
const TEXT_EXTENSIONS = new Set([
  'txt', 'text', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'cfg',
  'csv', 'tsv', 'log', 'xml', 'css', 'scss', 'less', 'js', 'jsx', 'ts',
  'tsx', 'mjs', 'cjs', 'vue', 'svelte', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'c', 'h',
  'cpp', 'hpp', 'cs', 'php', 'sh', 'bash', 'zsh', 'sql', 'env', 'gitignore', 'dockerfile',
]);

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.');
  return index <= 0 ? '' : name.slice(index + 1).toLowerCase();
}

export function isImageFileName(name: string): boolean {
  return IMAGE_EXTENSIONS.has(extensionOf(name));
}

function workspaceFileUrl(workspaceId: string, path: string): string {
  return `${browserApiBase()}/api/workspaces/${encodeURIComponent(workspaceId)}/file?path=${encodeURIComponent(path)}`;
}

function workspacePreviewUrl(workspaceId: string, path: string): string {
  return `${browserApiBase()}/api/workspaces/${encodeURIComponent(workspaceId)}/preview?path=${encodeURIComponent(path)}`;
}

function homeFileUrl(path: string): string {
  return `${browserApiBase()}/api/home/file?path=${encodeURIComponent(path)}`;
}

function homePreviewUrl(path: string): string {
  return `${browserApiBase()}/api/home/preview?path=${encodeURIComponent(path)}`;
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  return token === null ? {} : { Authorization: `Bearer ${token}` };
}

function triggerDownload(url: string, name: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/** File preview content rendered inside a sidebar tab. */
export function FilePreviewView({ target }: { target: PreviewTarget }) {
  const { t } = useI18n();
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [textTruncated, setTextTruncated] = useState(false);
  const [textFailed, setTextFailed] = useState(false);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [blobLoading, setBlobLoading] = useState(false);
  const [blobFailed, setBlobFailed] = useState(false);

  const extension = extensionOf(target.name);
  const isImage = IMAGE_EXTENSIONS.has(extension);
  const isPdf = extension === 'pdf';
  const isHtml = extension === 'html' || extension === 'htm';
  const isMarkdown = extension === 'md' || extension === 'markdown';
  const isCode = CODE_EXTENSIONS.has(extension);
  const isOffice = OFFICE_EXTENSIONS.has(extension);
  const isText = TEXT_EXTENSIONS.has(extension) || extension === '';
  const fileUrl =
    target.scope === 'home'
      ? homeFileUrl(target.path)
      : workspaceFileUrl(target.workspaceId, target.path);
  const previewUrl =
    target.scope === 'home'
      ? homePreviewUrl(target.path)
      : workspacePreviewUrl(target.workspaceId, target.path);

  // Preview auth must match the rest of the app (Bearer token): the session
  // cookie is gone after a browser restart, so raw URL loading would 401.
  useEffect(() => {
    setTextContent(null);
    setTextFailed(false);
    setTextTruncated(false);
    setBlobUrl(null);
    setBlobFailed(false);
    setBlobLoading(false);
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const fail = (error: unknown) => {
      if (error instanceof Error && error.name === 'AbortError') return;
      if (isImage || isPdf || isHtml || isOffice) setBlobFailed(true);
      else setTextFailed(true);
    };
    if (isImage || isPdf || isHtml || isOffice) {
      setBlobLoading(true);
      fetch(isOffice ? previewUrl : fileUrl, {
        credentials: 'include',
        headers: authHeaders(),
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) throw new Error(`preview failed (${response.status})`);
          return response.blob();
        })
        .then((blob) => {
          if (controller.signal.aborted) return;
          objectUrl = URL.createObjectURL(blob);
          setBlobUrl(objectUrl);
        })
        .catch(fail)
        .finally(() => setBlobLoading(false));
    } else if (isText || isMarkdown || isCode) {
      setTextLoading(true);
      fetch(fileUrl, {
        credentials: 'include',
        headers: authHeaders(),
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) throw new Error(`preview failed (${response.status})`);
          const raw = await response.text();
          setTextContent(raw.length > 500_000 ? raw.slice(0, 500_000) : raw);
          setTextTruncated(raw.length > 500_000);
        })
        .catch(fail)
        .finally(() => setTextLoading(false));
    }
    return () => {
      controller.abort();
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    };
  }, [target, fileUrl, previewUrl, isImage, isPdf, isHtml, isMarkdown, isCode, isOffice, isText]);

  const download = async () => {
    if (blobUrl !== null) {
      triggerDownload(blobUrl, target.name);
      return;
    }
    try {
      const response = await fetch(fileUrl, {
        credentials: 'include',
        headers: authHeaders(),
      });
      if (!response.ok) return;
      const url = URL.createObjectURL(await response.blob());
      triggerDownload(url, target.name);
      URL.revokeObjectURL(url);
    } catch {
      // Download failures stay silent; the preview area already reports errors.
    }
  };

  const isBinary = isImage || isPdf || isHtml || isOffice;
  const loading = isBinary
    ? blobLoading || (blobUrl === null && !blobFailed)
    : (isText || isMarkdown || isCode) && (textLoading || (textContent === null && !textFailed));
  const failed = isBinary ? blobFailed : textFailed;
  const pathLabel = target.scope === 'home' ? `~/${target.path}` : target.path;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-black/[0.05] px-3 text-[11px] dark:border-white/[0.06]">
        <span className="min-w-0 flex-1 truncate text-[#81858C] dark:text-[#ADB2B8]">
          {pathLabel}
        </span>
        <button
          type="button"
          onClick={() => void download()}
          aria-label={t('chat.preview.download')}
          title={t('chat.preview.download')}
          className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-[#61666B] transition-colors hover:bg-black/5 dark:text-[#CFD3D6] dark:hover:bg-white/10"
        >
          <Download className="size-3.5" />
        </button>
        {blobUrl !== null ? (
          <a
            href={blobUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={t('chat.preview.open')}
            title={t('chat.preview.open')}
            className="grid size-7 shrink-0 place-items-center rounded-lg text-[#61666B] transition-colors hover:bg-black/5 dark:text-[#CFD3D6] dark:hover:bg-white/10"
          >
            <ExternalLink className="size-3.5" />
          </a>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-[#F7F8F9] dark:bg-[#1B1B1C]">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-[#81858C] dark:text-[#ADB2B8]">
            <Loader2 className="size-4 animate-spin" />
            {t('chat.preview.loading')}
          </div>
        ) : failed ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-sm text-[#81858C] dark:text-[#ADB2B8]">
            {t('chat.preview.failed')}
          </div>
        ) : isImage && blobUrl !== null ? (
          <div className="flex min-h-full items-center justify-center p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={blobUrl}
              alt={target.name}
              className="max-h-full max-w-full rounded-lg object-contain shadow-sm"
            />
          </div>
        ) : (isPdf || isOffice) && blobUrl !== null ? (
          <iframe src={blobUrl} title={target.name} className="h-full w-full border-0 bg-white" />
        ) : isHtml && blobUrl !== null ? (
          // Sandbox without allow-same-origin: rendered HTML runs in an opaque
          // origin so its scripts cannot reach the app's token or storage.
          <iframe
            src={blobUrl}
            title={target.name}
            sandbox="allow-scripts allow-popups allow-forms allow-modals"
            className="h-full w-full border-0 bg-white"
          />
        ) : isMarkdown && textContent !== null ? (
          <div className="flex min-h-full flex-col">
            <div className="mx-auto w-full max-w-[860px] flex-1 px-4 py-4 sm:px-6">
              <Markdown content={textContent} />
            </div>
            {textTruncated ? (
              <p className="shrink-0 border-t px-4 py-2 text-[11px] text-[#81858C] dark:text-[#ADB2B8]">
                {t('chat.preview.truncated')}
              </p>
            ) : null}
          </div>
        ) : isCode && textContent !== null ? (
          <div className="flex h-full min-h-0 flex-col">
            <div className="min-h-0 flex-1">
              <CodePreview code={textContent} extension={extension} />
            </div>
            {textTruncated ? (
              <p className="shrink-0 border-t px-4 py-2 text-[11px] text-[#81858C] dark:text-[#ADB2B8]">
                {t('chat.preview.truncated')}
              </p>
            ) : null}
          </div>
        ) : isText ? (
          <div className="flex min-h-full flex-col">
            <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-[12px] leading-5 text-[#0F1115] dark:text-[#F9FAFB]">
              {textContent}
            </pre>
            {textTruncated ? (
              <p className="shrink-0 border-t px-4 py-2 text-[11px] text-[#81858C] dark:text-[#ADB2B8]">
                {t('chat.preview.truncated')}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-sm text-[#61666B] dark:text-[#CFD3D6]">
              {t('chat.preview.unsupported')}
            </p>
            <button
              type="button"
              onClick={() => void download()}
              className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl bg-[#0F1115] px-4 text-sm text-white dark:bg-[#F9FAFB] dark:text-[#0F1115]"
            >
              <Download className="size-4" />
              {t('chat.preview.download')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
