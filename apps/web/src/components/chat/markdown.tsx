'use client';

import { Check, Copy } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import 'highlight.js/styles/github-dark.css';
import { cn } from '@/lib/utils';

function toText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(toText).join('');
  if (typeof node === 'object' && 'props' in (node as object)) {
    return toText((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return '';
}

function CodeBlock({
  language,
  children,
}: {
  language?: string;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  function copy(): void {
    void navigator.clipboard.writeText(toText(children)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <div className="my-3 overflow-hidden rounded-md border border-zinc-800 bg-zinc-950">
      <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-1.5">
        <span className="font-mono text-xs text-zinc-400">
          {language ?? 'text'}
        </span>
        <button
          type="button"
          onClick={copy}
          className="flex items-center gap-1 rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 text-xs leading-relaxed text-zinc-100">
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
    return (
      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
        {children}
      </code>
    );
  },
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto">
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

export function Markdown({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  return (
    <div className={cn('prose prose-sm dark:prose-invert max-w-none', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex, rehypeHighlight]}
        components={components}
      >
        {normalizeDisplayMath(content)}
      </ReactMarkdown>
    </div>
  );
}
