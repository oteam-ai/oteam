'use client';

import { memo, useRef, type ReactNode, useState } from 'react';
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
// Streaming tail: skip KaTeX + syntax highlighting while text is still arriving;
// the full render after the stream restores them in one pass.
const REMARK_PLUGINS_LITE = [remarkGfm];
const REHYPE_PLUGINS_LITE: [] = [];

/** DSH-styled markdown body used for assistant answers. */
export const Markdown = memo(function Markdown({
  content,
  className,
  lite,
}: {
  content: string;
  className?: string;
  lite?: boolean;
}) {
  return (
    <div className={cn(css.markdown, className)}>
      <ReactMarkdown
        remarkPlugins={lite ? REMARK_PLUGINS_LITE : REMARK_PLUGINS}
        rehypePlugins={lite ? REHYPE_PLUGINS_LITE : REHYPE_PLUGINS}
        components={components}
      >
        {normalizeDisplayMath(content)}
      </ReactMarkdown>
    </div>
  );
});

type BlockSplitState = {
  source: string;
  blocks: string[];
  blockStart: number;
  pos: number;
  fence: { char: string; len: number } | null;
  inMath: boolean;
  prevLine: string;
};

const LIST_ITEM_RE = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const PREV_LIST_ITEM_RE = /^\s*(?:[-*+]|\d{1,9}[.)])[ \t]/;

function nextNonBlankLine(
  source: string,
  from: number,
): { line: string; terminated: boolean } | null {
  let start = from;
  while (start < source.length) {
    const nl = source.indexOf('\n', start);
    const end = nl === -1 ? source.length : nl;
    const line = source.slice(start, end);
    if (line.trim() !== '') return { line, terminated: nl !== -1 };
    if (nl === -1) return null;
    start = end + 1;
  }
  return null;
}

// Advance the block scanner over complete lines only. A split point is a blank
// line outside code fences and $$ math blocks; list/quote/indent continuations
// are kept together so blocks stay semantically intact. Incremental while the
// normalized source only grows (math promotion can rewrite it, hence the
// startsWith guard in the component).
function advanceSplit(state: BlockSplitState, source: string): void {
  let lineStart = state.pos;
  while (lineStart < source.length) {
    const nl = source.indexOf('\n', lineStart);
    if (nl === -1) break;
    const line = source.slice(lineStart, nl);
    const trimmed = line.trim();
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (state.fence === null) {
      if (marker !== undefined) {
        state.fence = { char: marker.charAt(0), len: marker.length };
      } else if (trimmed === '$$') {
        state.inMath = !state.inMath;
      }
    } else if (
      marker !== undefined &&
      marker.charAt(0) === state.fence.char &&
      marker.length >= state.fence.len &&
      line.slice(line.indexOf(marker) + marker.length).trim() === ''
    ) {
      state.fence = null;
    }
    if (trimmed === '' && state.fence === null && !state.inMath) {
      const next = nextNonBlankLine(source, nl + 1);
      // End-of-content is not a boundary: more text may still arrive and
      // continue a list/quote. Stop here and revisit once the next line
      // completes; consuming the blank line would lose the split forever.
      if (next === null || !next.terminated) break;
      const nextLine = next.line;
      const safe =
        !/^ {2,}/.test(nextLine) &&
        !/^\t/.test(nextLine) &&
        !/^ {0,3}>/.test(nextLine) &&
        !(LIST_ITEM_RE.test(nextLine) && PREV_LIST_ITEM_RE.test(state.prevLine));
      if (safe) {
        const block = source.slice(state.blockStart, lineStart);
        if (block.trim() !== '') state.blocks.push(block);
        state.blockStart = nl + 1;
      }
    }
    if (trimmed !== '') state.prevLine = line;
    lineStart = nl + 1;
  }
  state.pos = lineStart;
  state.source = source;
}

/**
 * Streaming answer body: finalized blocks render once with full fidelity
 * (memoized Markdown islands), only the active tail re-parses per delta —
 * O(n) total instead of re-parsing the whole answer on every chunk.
 */
export function StreamingMarkdown({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  const stateRef = useRef<BlockSplitState | null>(null);
  const normalized = normalizeDisplayMath(content);
  let state = stateRef.current;
  if (state === null || !normalized.startsWith(state.source)) {
    state = {
      source: '',
      blocks: [],
      blockStart: 0,
      pos: 0,
      fence: null,
      inMath: false,
      prevLine: '',
    };
    stateRef.current = state;
  }
  advanceSplit(state, normalized);
  const tail = normalized.slice(state.blockStart);
  return (
    <div className={cn(css.markdown, css.streaming, className)}>
      {state.blocks.map((block, index) => (
        <Markdown key={index} content={block} />
      ))}
      {tail.trim() !== '' ? <Markdown content={tail} lite /> : null}
    </div>
  );
}
