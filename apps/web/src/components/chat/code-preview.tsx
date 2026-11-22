'use client';

import { useMemo, useState, type ReactElement } from 'react';
import hljs from 'highlight.js/lib/common';
import { DshCheck, DshCopy } from '@/components/chat/dsh-icons';
import { copyText } from '@/lib/clipboard';
import { useI18n } from '@/i18n';

/** Source-like extensions rendered in the code editor view (highlighted + line numbers). */
export const CODE_EXTENSIONS = new Set([
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'vue', 'svelte', 'py', 'rb', 'go', 'rs',
  'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'sh', 'bash', 'zsh', 'sql',
  'css', 'scss', 'less', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'xml', 'ini', 'cfg',
]);

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  ts: 'typescript', tsx: 'typescript',
  py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin',
  c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', php: 'php',
  sh: 'bash', bash: 'bash', zsh: 'bash', sql: 'sql',
  css: 'css', scss: 'scss', less: 'less',
  json: 'json', jsonc: 'json', yaml: 'yaml', yml: 'yaml', toml: 'ini',
  xml: 'xml', vue: 'xml', svelte: 'xml', ini: 'ini', cfg: 'ini',
};

function escapeHtml(source: string): string {
  return source
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Split highlight.js HTML into self-contained lines. Spans that cross a newline
 * (block comments, multi-line strings) are closed at each line end and reopened
 * on the next so every line stays balanced and the gutter aligns exactly.
 */
function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let current = '';
  const closeAll = (): string => open.map(() => '</span>').join('');
  const openAll = (): string => open.join('');
  const tokenRe = /<[^>]*>|[^<]+/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(html)) !== null) {
    const token = match[0];
    if (token.startsWith('<')) {
      if (token.startsWith('</')) {
        open.pop();
      } else if (!token.endsWith('/>')) {
        open.push(token);
      }
      current += token;
      continue;
    }
    const parts = token.split('\n');
    current += parts[0];
    for (let i = 1; i < parts.length; i += 1) {
      lines.push(current + closeAll());
      current = openAll() + parts[i];
    }
  }
  lines.push(current + closeAll());
  return lines;
}

/** Code-editor style preview: syntax highlighting, a sticky line-number gutter,
 * a language/line-count toolbar and a copy action. */
export function CodePreview({
  code,
  extension,
}: {
  code: string;
  extension: string;
}): ReactElement {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const { lines, language } = useMemo(() => {
    const mapped = LANGUAGE_BY_EXTENSION[extension];
    const registered = mapped !== undefined && hljs.getLanguage(mapped) !== undefined;
    const html = registered
      ? hljs.highlight(code, { language: mapped, ignoreIllegals: true }).value
      : escapeHtml(code);
    return { lines: splitHighlightedLines(html), language: registered ? mapped : null };
  }, [code, extension]);

  const label = (language ?? (extension || 'text')).toUpperCase();

  function copy(): void {
    void copyText(code).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-white dark:bg-[#0D1117]">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/[0.06] px-4 py-2 dark:border-white/10">
        <div className="flex min-w-0 items-center gap-2 text-[11px] leading-4">
          <span className="rounded-md bg-[#F2F3F5] px-1.5 py-0.5 font-mono font-medium text-[#61666B] dark:bg-[#21262D] dark:text-[#CFD3D6]">
            {label}
          </span>
          <span className="text-[#81858C] dark:text-[#8B949E]">
            {t('chat.preview.lines', { count: lines.length })}
          </span>
        </div>
        <button
          type="button"
          onClick={copy}
          className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[11px] leading-4 text-[#61666B] transition-colors hover:bg-black/5 dark:text-[#CFD3D6] dark:hover:bg-white/10"
        >
          {copied ? <DshCheck size={13} /> : <DshCopy size={13} />}
          {copied ? t('chat.copiedMessage') : t('chat.preview.copyCode')}
        </button>
      </div>
      <div className="code-editor-scroll min-h-0 flex-1 overflow-auto">
        <div className="min-w-fit py-2 font-mono text-[12.5px] leading-5">
          {lines.map((line, index) => (
            <div
              key={index}
              className="flex hover:bg-[#F6F8FA] dark:hover:bg-[#161B22]"
            >
              <span className="code-editor-gutter sticky left-0 z-10 w-14 shrink-0 select-none border-r border-black/[0.06] bg-[#F6F8FA] pr-3 text-right text-[#8C959F] dark:border-white/[0.06] dark:bg-[#161B22] dark:text-[#484F58]">
                {index + 1}
              </span>
              <code
                className="whitespace-pre px-4 text-[#24292E] dark:text-[#C9D1D9]"
                dangerouslySetInnerHTML={{ __html: line }}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}