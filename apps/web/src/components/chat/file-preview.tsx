'use client';

import { useEffect, useState } from 'react';
import { Download, ExternalLink, Loader2, X } from 'lucide-react';
import { browserApiBase } from '@/lib/api-base';
import { useI18n } from '@/i18n';

/** One workspace file opened from the answer's changed-file list. */
export interface PreviewTarget {
  workspaceId: string;
  path: string;
  name: string;
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico']);
const OFFICE_EXTENSIONS = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf']);
const TEXT_EXTENSIONS = new Set([
  'md', 'markdown', 'txt', 'text', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'cfg',
  'csv', 'tsv', 'log', 'xml', 'html', 'htm', 'css', 'scss', 'less', 'js', 'jsx', 'ts',
  'tsx', 'mjs', 'cjs', 'vue', 'svelte', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'c', 'h',
  'cpp', 'hpp', 'cs', 'php', 'sh', 'bash', 'zsh', 'sql', 'env', 'gitignore', 'dockerfile',
]);

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.');
  return index <= 0 ? '' : name.slice(index + 1).toLowerCase();
}

export function workspaceFileUrl(workspaceId: string, path: string): string {
  return `${browserApiBase()}/api/workspaces/${encodeURIComponent(workspaceId)}/file?path=${encodeURIComponent(path)}`;
}

export function workspacePreviewUrl(workspaceId: string, path: string): string {
  return `${browserApiBase()}/api/workspaces/${encodeURIComponent(workspaceId)}/preview?path=${encodeURIComponent(path)}`;
}

/** Right-side preview drawer for images, PDFs, office documents and text files. */
export function FilePreviewPanel({
  target,
  onClose,
}: {
  target: PreviewTarget | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [textTruncated, setTextTruncated] = useState(false);
  const [textFailed, setTextFailed] = useState(false);

  const extension = target === null ? '' : extensionOf(target.name);
  const isImage = target !== null && IMAGE_EXTENSIONS.has(extension);
  const isPdf = extension === 'pdf';
  const isOffice = OFFICE_EXTENSIONS.has(extension);
  const isText = TEXT_EXTENSIONS.has(extension) || extension === '';
  const fileUrl = target === null ? '' : workspaceFileUrl(target.workspaceId, target.path);
  const previewUrl = target === null ? '' : workspacePreviewUrl(target.workspaceId, target.path);

  useEffect(() => {
    setTextContent(null);
    setTextFailed(false);
    setTextTruncated(false);
    if (target === null || isImage || isPdf || isOffice || !isText) return undefined;
    const controller = new AbortController();
    setTextLoading(true);
    fetch(fileUrl, { credentials: 'include', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`preview failed (${response.status})`);
        const raw = await response.text();
        setTextContent(raw.length > 500_000 ? raw.slice(0, 500_000) : raw);
        setTextTruncated(raw.length > 500_000);
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === 'AbortError') return;
        setTextFailed(true);
      })
      .finally(() => setTextLoading(false));
    return () => controller.abort();
  }, [target, fileUrl, isImage, isPdf, isOffice, isText]);

  if (target === null) return null;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/20" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-label={t('chat.preview.title')}
        className="fixed right-0 top-0 z-50 flex h-dvh w-[min(760px,55vw)] min-w-[340px] max-w-full flex-col border-l bg-background shadow-2xl"
      >
        <header className="flex shrink-0 items-center gap-2 border-b px-4 py-3">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium text-[#0F1115] dark:text-[#F9FAFB]">
              {target.name}
            </span>
            <span className="truncate text-[11px] text-[#81858C] dark:text-[#ADB2B8]">
              {target.path}
            </span>
          </div>
          <a
            href={fileUrl}
            download={target.name}
            aria-label={t('chat.preview.download')}
            title={t('chat.preview.download')}
            className="grid size-8 place-items-center rounded-lg text-[#61666B] transition-colors hover:bg-black/5 dark:text-[#CFD3D6] dark:hover:bg-white/10"
          >
            <Download className="size-4" />
          </a>
          <a
            href={fileUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={t('chat.preview.open')}
            title={t('chat.preview.open')}
            className="grid size-8 place-items-center rounded-lg text-[#61666B] transition-colors hover:bg-black/5 dark:text-[#CFD3D6] dark:hover:bg-white/10"
          >
            <ExternalLink className="size-4" />
          </a>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('chat.preview.close')}
            title={t('chat.preview.close')}
            className="grid size-8 cursor-pointer place-items-center rounded-lg text-[#61666B] transition-colors hover:bg-black/5 dark:text-[#CFD3D6] dark:hover:bg-white/10"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-auto bg-[#F7F8F9] dark:bg-[#1B1B1C]">
          {isImage ? (
            <div className="flex min-h-full items-center justify-center p-6">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={fileUrl}
                alt={target.name}
                className="max-h-full max-w-full rounded-lg object-contain shadow-sm"
              />
            </div>
          ) : isPdf ? (
            <iframe src={fileUrl} title={target.name} className="h-full w-full border-0 bg-white" />
          ) : isOffice ? (
            <iframe
              src={previewUrl}
              title={target.name}
              className="h-full w-full border-0 bg-white"
            />
          ) : isText ? (
            textLoading ? (
              <div className="flex h-full items-center justify-center gap-2 text-sm text-[#81858C] dark:text-[#ADB2B8]">
                <Loader2 className="size-4 animate-spin" />
                {t('chat.preview.loading')}
              </div>
            ) : textFailed ? (
              <div className="flex h-full items-center justify-center px-6 text-center text-sm text-[#81858C] dark:text-[#ADB2B8]">
                {t('chat.preview.unsupported')}
              </div>
            ) : (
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
            )
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
              <p className="text-sm text-[#61666B] dark:text-[#CFD3D6]">
                {t('chat.preview.unsupported')}
              </p>
              <a
                href={fileUrl}
                download={target.name}
                className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#0F1115] px-4 text-sm text-white dark:bg-[#F9FAFB] dark:text-[#0F1115]"
              >
                <Download className="size-4" />
                {t('chat.preview.download')}
              </a>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
