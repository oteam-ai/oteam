'use client';

import { memo, type ReactNode, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import 'highlight.js/styles/github.css';
import './code-highlight-dark.css';
import { DshCheck, DshCopy } from '@/components/chat/dsh-icons';
import { cn } from '@/lib/utils';
import { copyText } from '@/lib/clipboard';
import css from './markdown.module.css';

function toText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(toText).join('');
  if (typeof node === 'object' && 'props' in (node as object)) {
    return toText((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return '';
}

/**
 * DSH code block: rounded 16px neutral surface, 11/18 banner with the info
 * string and a copy action, 11/19 monospace body inset 16px.
 */
function CodeBlock({
  language,
  children,
}: {
  language?: string;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  function copy(): void {
    void copyText(toText(children)).then((copied) => {
      if (!copied) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <div className="my-4 overflow-hidden rounded-2xl bg-[#F9FAFB] text-[#0F1115] dark:bg-[#1B1B1C] dark:text-[#F9FAFB]">
      <div className="flex items-center justify-between gap-3 rounded-t-2xl bg-[#F9FAFB] px-3.5 py-[9px] dark:bg-[#2C2C2E]">
        <span className="min-w-0 truncate font-mono text-[11px] leading-[18px]">
          {language ?? 'text'}
        </span>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? 'Copied' : 'Copy code'}
          className="flex shrink-0 cursor-pointer items-center text-[#81858C] transition-colors hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:text-[#F9FAFB]"
        >
          {copied ? <DshCheck size={14} /> : <DshCopy size={14} />}
        </button>
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all p-4 font-mono text-[11px] leading-[19px]">
        {children}
      </pre>
    </div>
  );
}

const components: Components = {
  pre: ({ children }) => {
    const first = Array.isArray(children) ? children[0] : children;
    const className =
      (first as { props?: { className?: string } } | undefined)?.props
        ?.className ?? '';
    const language = /language-(\w+)/.exec(className)?.[1];
    return <CodeBlock language={language}>{children}</CodeBlock>;
  },
  code: ({ className, children }) => {
    if (className) {
      return <code className={cn('font-mono', className)}>{children}</code>;
    }
    if (toText(children).includes('\n')) {
      return <code className="font-mono">{children}</code>;
    }
    // Inline chip styling lives in markdown.module.css (`:not(pre) > code`).
    return <code>{children}</code>;
  },
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className={css.tableScroll}>
      <table>{children}</table>
    </div>
  ),
};

// remark-math only treats multi-line `$$` blocks as display math; promote
// single-line `$$...$$` (a common LLM output style) to block form.
function normalizeDisplayMath(content: string): string {
  return content.replace(
    /\$\$([^\n]+?)\$\$/g,
    (_match, inner: string) => `\n\n$$\n${inner}\n$$\n`,
  );
}

// Stable identities: react-markdown re-parses on every render, so these (plus
// the memo below) keep finished messages from re-parsing on each stream delta.
const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex, rehypeHighlight];

/** DSH-styled markdown body used for assistant answers. */
export const Markdown = memo(function Markdown({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  return (
    <div className={cn(css.markdown, className)}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={components}
      >
        {normalizeDisplayMath(content)}
      </ReactMarkdown>
    </div>
  );
});
