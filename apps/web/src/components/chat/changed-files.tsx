'use client';

import { useState } from 'react';
import type { ChangedFile } from '@oteam/shared';
import { ChevronRight, Eye } from 'lucide-react';
import { DshChevronDown, DshFolder } from '@/components/chat/dsh-icons';
import { formatAttachmentSize } from '@/lib/attachments';
import { useI18n } from '@/i18n';
import type { PreviewTarget } from './file-preview';
import { WorkspaceBrowserDialog } from './workspace-browser';

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico']);
const CODE_EXTENSIONS = new Set([
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'py', 'rb', 'go', 'rs', 'java', 'kt',
  'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'sh', 'bash', 'zsh', 'sql', 'css', 'scss',
  'less', 'vue', 'svelte',
]);

export function extensionOf(name: string): string {
  const index = name.lastIndexOf('.');
  return index <= 0 ? '' : name.slice(index + 1).toLowerCase();
}

export function tileStyle(extension: string): { label: string; className: string } {
  if (IMAGE_EXTENSIONS.has(extension)) {
    return { label: extension.toUpperCase().slice(0, 4), className: 'bg-[#EEE8FF] text-[#7C4DFF] dark:bg-[#3A3157] dark:text-[#C4B5FD]' };
  }
  if (extension === 'md') {
    return { label: 'MD', className: 'bg-[#E7F0FF] text-[#4176E6] dark:bg-[#273449] dark:text-[#7AAAFF]' };
  }
  if (extension === 'pdf') {
    return { label: 'PDF', className: 'bg-[#FFE9E9] text-[#DF1419] dark:bg-[#44292A] dark:text-[#FF7A7A]' };
  }
  if (['doc', 'docx', 'odt', 'rtf'].includes(extension)) {
    return { label: extension === 'docx' ? 'DOC' : extension.toUpperCase(), className: 'bg-[#E7F0FF] text-[#2B6CB0] dark:bg-[#273449] dark:text-[#93C5FD]' };
  }
  if (['xls', 'xlsx', 'csv', 'ods'].includes(extension)) {
    return { label: extension === 'xlsx' ? 'XLS' : extension.toUpperCase(), className: 'bg-[#E6F7EF] text-[#089446] dark:bg-[#1F3A31] dark:text-[#4ADE80]' };
  }
  if (CODE_EXTENSIONS.has(extension)) {
    return { label: extension.toUpperCase().slice(0, 4), className: 'bg-[#E8F7FA] text-[#0E7490] dark:bg-[#1F343A] dark:text-[#67E8F9]' };
  }
  return { label: extension === '' ? 'FILE' : extension.toUpperCase().slice(0, 4), className: 'bg-[#EEF0F2] text-[#61666B] dark:bg-[#353638] dark:text-[#CFD3D6]' };
}

/** Side-effect noise that never earns a main card (still reachable via browse). */
const NOISE_EXTENSIONS = new Set([
  'log', 'tmp', 'temp', 'lock', 'bak', 'swp', 'swo', 'pyc', 'pyo', 'o', 'obj',
  'class', 'map', 'tsbuildinfo',
]);
const NOISE_NAMES = new Set([
  'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock',
  '.ds_store', 'thumbs.db',
]);
/** Deliverable formats outrank source code when picking main cards. */
const DELIVERABLE_EXTENSIONS = new Set([
  'md', 'markdown', 'html', 'htm', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt',
  'pptx', 'odt', 'ods', 'odp', 'rtf', 'csv', 'txt', 'png', 'jpg', 'jpeg', 'gif',
  'webp', 'avif', 'svg', 'mp4', 'webm', 'mp3', 'wav', 'zip',
]);
const MAIN_FILE_LIMIT = 4;

function isNoise(file: ChangedFile): boolean {
  if (file.path.split('/').some((part) => part.startsWith('.'))) return true;
  if (NOISE_NAMES.has(file.name.toLowerCase())) return true;
  return NOISE_EXTENSIONS.has(extensionOf(file.name));
}

function deliverableTier(file: ChangedFile): number {
  const extension = extensionOf(file.name);
  if (DELIVERABLE_EXTENSIONS.has(extension)) return 0;
  if (CODE_EXTENSIONS.has(extension)) return 1;
  return 2;
}

/** Shallow deliverables first, then larger/newer files; capped to a few cards. */
export function mainFiles(files: ChangedFile[]): ChangedFile[] {
  const candidates = files.filter((file) => !isNoise(file));
  const pool = candidates.length > 0 ? candidates : files;
  return [...pool]
    .sort(
      (left, right) =>
        left.path.split('/').length - right.path.split('/').length ||
        deliverableTier(left) - deliverableTier(right) ||
        right.size - left.size ||
        right.mtimeMs - left.mtimeMs,
    )
    .slice(0, MAIN_FILE_LIMIT);
}

/** Main changed-file cards after the answer; the rest via the directory browser. */
export function ChangedFiles({
  files,
  workspaceId,
  onPreview,
}: {
  files: ChangedFile[];
  workspaceId: string | null;
  onPreview: (target: PreviewTarget) => void;
}) {
  const { t } = useI18n();
  const [browsing, setBrowsing] = useState(false);
  if (files.length === 0 || workspaceId === null) return null;

  const main = mainFiles(files);

  return (
    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2" data-changed-files>
      {main.map((file) => {
        const extension = extensionOf(file.name);
        const tile = tileStyle(extension);
        const description = `${file.changeType === 'added' ? t('chat.files.added') : t('chat.files.modified')} · ${formatAttachmentSize(file.size)}`;
        return (
          <button
            key={file.path}
            type="button"
            onClick={() => onPreview({ scope: 'workspace', workspaceId, path: file.path, name: file.name })}
            aria-label={t('chat.files.openPreview', { name: file.name })}
            title={file.path}
            className="group flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-2xl border border-black/[0.05] bg-[#F7F8F9] p-3 text-left transition-colors hover:bg-[#F1F3F5] dark:border-white/[0.06] dark:bg-[#252527] dark:hover:bg-[#2C2C2E]"
          >
            <span className={`grid size-11 shrink-0 place-items-center rounded-xl text-[11px] font-semibold ${tile.className}`}>
              {tile.label}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[14px] font-medium leading-5 text-[#0F1115] dark:text-[#F9FAFB]">
                {file.name}
              </span>
              <span className="truncate text-[12px] leading-4 text-[#81858C] dark:text-[#ADB2B8]">
                {description}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1 text-[#81858C] dark:text-[#ADB2B8]">
              <span className="grid size-7 place-items-center rounded-lg bg-[#EDF3FE] text-[#4176E6] dark:bg-[#273449] dark:text-[#7AAAFF]">
                <Eye className="size-4" />
              </span>
              <DshChevronDown size={12} />
            </span>
          </button>
        );
      })}
      <button
        type="button"
        onClick={() => setBrowsing(true)}
        className="flex min-h-[42px] w-full min-w-0 cursor-pointer items-center gap-2 rounded-2xl border border-black/[0.05] px-3 py-2 text-left transition-colors hover:bg-[#F1F3F5] sm:col-span-2 dark:border-white/[0.06] dark:hover:bg-[#2C2C2E]"
      >
        <DshFolder size={16} className="shrink-0 text-[#81858C] dark:text-[#ADB2B8]" />
        <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-[#353638] dark:text-[#CFD3D6]">
          {t('chat.files.browse')}
        </span>
        <span className="shrink-0 text-[12px] leading-4 text-[#81858C] dark:text-[#ADB2B8]">
          {t('chat.files.changeCount', { count: files.length })}
        </span>
        <ChevronRight className="size-3.5 shrink-0 text-[#81858C] dark:text-[#ADB2B8]" />
      </button>
      {browsing ? (
        <WorkspaceBrowserDialog
          workspaceId={workspaceId}
          onClose={() => setBrowsing(false)}
          onPreview={onPreview}
        />
      ) : null}
    </div>
  );
}
