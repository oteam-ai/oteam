'use client';

import {
  Brain, BookOpen, CheckCircle2, ChevronDown, Clock, Loader2, Sparkles, Wrench, XCircle,
} from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import type { AgentToolView, AgentTurnSummary, AssistantTurnView } from '@/lib/agent-turn';
import { formatDuration } from '@/lib/format-duration';
import { copyText } from '@/lib/clipboard';
import { ChangedFiles } from '@/components/chat/changed-files';
import { CitationCard } from '@/components/knowledge/knowledge-page';
import type { PreviewTarget } from '@/components/chat/file-preview';
import { formatMessageTime, formatTokenUsage } from '@/lib/message-meta';
import { DshBranch, DshCheck, DshCopy, DshDatabase } from '@/components/chat/dsh-icons';
import { OteamMark } from '@/components/brand/oteam-mark';
import { cn } from '@/lib/utils';
import { shortenDisplayPaths, useUserHome } from '@/lib/display-path';
import { Markdown, StreamingMarkdown } from '@/components/chat/markdown';
import { useI18n } from '@/i18n';

/** Render one assistant turn: thinking block, tool chain, answer and timings. */
export const AssistantTurn = memo(function AssistantTurn({
  view,
  timestamp,
  onFork,
  workspaceId,
  onPreviewFile,
}: {
  view: AssistantTurnView;
  timestamp?: string;
  onFork?: (() => void) | undefined;
  workspaceId?: string | null;
  onPreviewFile?: (target: PreviewTarget) => void;
}) {
  const { t, locale } = useI18n();
  const hasAnswer = view.text !== '';
  const showReasoning = view.reasoning !== '' || view.streaming;

  return (
    <div className="oteam-message flex justify-start">
      <div className="flex w-full min-w-0 max-w-full flex-col gap-1">
        {view.knowledgeStatus !== undefined ? (
          <div role="status" className="flex items-center gap-1.5 self-start text-[13px] leading-5 text-muted-foreground">
            {view.knowledgeStatus.status === 'started' ? <Loader2 className="size-3.5 animate-spin" /> : view.knowledgeStatus.status === 'failed' ? <XCircle className="size-3.5 text-destructive" /> : <BookOpen className="size-3.5" />}
            <span>
              {view.knowledgeStatus.status === 'started'
                ? t('chat.knowledgeSearching')
                : view.knowledgeStatus.status === 'failed'
                  ? t('chat.knowledgeFailed')
                  : (view.knowledgeStatus.citationCount ?? 0) === 0
                    ? t('chat.knowledgeNoEvidence')
                    : t('chat.knowledgeFound', { count: view.knowledgeStatus.citationCount ?? 0 })}
            </span>
          </div>
        ) : null}
        {showReasoning ? (
          <ReasoningBlock
            text={view.reasoning}
            streaming={view.streaming}
            thinkingMs={view.summary?.thinkingMs}
          />
        ) : null}
        {view.toolViews.length > 0 ? (
          <ToolChain tools={view.toolViews} streaming={view.streaming} />
        ) : null}
        {hasAnswer ? (
          <div className="mt-3 min-w-0 max-w-full self-start">
            {view.streaming ? (
              <StreamingMarkdown content={view.text} />
            ) : (
              <Markdown content={view.text} />
            )}
          </div>
        ) : null}
        {view.citations.length > 0 ? (
          <div className="mt-3 min-w-0 max-w-full self-start">
            <p className="mb-1.5 text-[11px] leading-4 text-[#ADB2B8] dark:text-[#81858C]">
              {t('knowledge.evidence')}
            </p>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {view.citations.map((citation, index) => (
                <CitationCard key={citation.id} citation={citation} index={index + 1} />
              ))}
            </div>
          </div>
        ) : null}
        {view.streaming ? <WorkingIndicator startedAt={timestamp} /> : null}
        {!view.streaming && (view.summary?.files?.length ?? 0) > 0 && onPreviewFile !== undefined ? (
          <ChangedFiles
            files={view.summary?.files ?? []}
            workspaceId={workspaceId ?? null}
            onPreview={onPreviewFile}
          />
        ) : null}
        {!view.streaming ? <TimingFooter summary={view.summary} /> : null}
        {(view.summary?.skills?.length ?? 0) > 0 ? (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] leading-4 text-[#ADB2B8] dark:text-[#81858C]">
            <Sparkles className="size-3.5" />
            <span>{t('chat.skillsUsed')}</span>
            {(view.summary?.skills ?? []).map((skill) => (
              <span
                key={skill.id}
                className="rounded-md bg-[#F2F3F5] px-1.5 py-0.5 text-[#61666B] dark:bg-[#2C2C2E] dark:text-[#CFD3D6]"
              >
                {skill.name}
              </span>
            ))}
          </div>
        ) : null}
        {!view.streaming ? (
          <AssistantActions
            text={view.text}
            usage={view.summary?.usage?.totalTokens}
            timestamp={timestamp}
            locale={locale}
            onFork={onFork}
          />
        ) : null}
      </div>
    </div>
  );
});

/** DSH answer footnote: copy, fork, token usage and the message time. */
function AssistantActions({
  text,
  usage,
  timestamp,
  locale,
  onFork,
}: {
  text: string;
  usage?: number;
  timestamp?: string;
  locale: 'zh' | 'en';
  onFork?: (() => void) | undefined;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const time = formatMessageTime(timestamp, locale);
  const tokens = usage === undefined ? '' : formatTokenUsage(usage);

  function copy(): void {
    void copyText(text).then((copied) => {
      if (!copied) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] leading-4 text-[#ADB2B8] dark:text-[#81858C]">
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? t('chat.copiedMessage') : t('chat.copyMessage')}
        title={copied ? t('chat.copiedMessage') : t('chat.copyMessage')}
        className="flex cursor-pointer items-center text-[#81858C] transition-colors hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:text-[#F9FAFB]"
      >
        {copied ? <DshCheck size={16} /> : <DshCopy size={16} />}
      </button>
      {onFork !== undefined ? (
        <button
          type="button"
          onClick={onFork}
          aria-label={t('chat.forkConversation')}
          title={t('chat.forkConversation')}
          className="flex cursor-pointer items-center text-[#81858C] transition-colors hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:text-[#F9FAFB]"
        >
          <DshBranch size={16} />
        </button>
      ) : null}
      {tokens !== '' ? (
        <span className="flex items-center gap-1 text-[#81858C] dark:text-[#ADB2B8]">
          <DshDatabase size={16} />
          {t('chat.usage')} {tokens} tok
        </span>
      ) : null}
      {time !== '' ? <span>{time}</span> : null}
    </div>
  );
}

/** Live turn status under the answer: spinning four-color O + elapsed clock.
   The start comes from the message timestamp (cached above the row tree), so
   a row remount mid-stream never resets the elapsed time. */
function WorkingIndicator({ startedAt }: { startedAt?: string }) {
  const { t } = useI18n();
  const parsed = startedAt !== undefined ? Date.parse(startedAt) : NaN;
  const startRef = useRef(Number.isFinite(parsed) ? parsed : Date.now());
  const [elapsedMs, setElapsedMs] = useState(() => Math.max(0, Date.now() - startRef.current));

  useEffect(() => {
    const timer = setInterval(
      () => setElapsedMs(Math.max(0, Date.now() - startRef.current)),
      1000,
    );
    return () => clearInterval(timer);
  }, []);

  const totalSeconds = Math.floor(elapsedMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  const label =
    hours > 0
      ? t('chat.working.hours', { hours, minutes, seconds })
      : minutes > 0
        ? t('chat.working.minutes', { minutes, seconds })
        : t('chat.working.seconds', { seconds });

  return (
    <div
      role="status"
      className="mt-2 flex items-center gap-2 self-start py-0.5 text-[13px] leading-5 text-[#81858C] dark:text-[#ADB2B8]"
    >
      <OteamMark animated className="size-4 shrink-0" />
      <span className="tabular-nums">{label}</span>
    </div>
  );
}

/** Collapsible thinking text; open while streaming, collapsed once answered. */
function ReasoningBlock({
  text,
  streaming,
  thinkingMs,
}: {
  text: string;
  streaming: boolean;
  thinkingMs?: number;
}) {
  const { t } = useI18n();
  const [manual, setManual] = useState<boolean | null>(null);
  const expanded = manual ?? streaming;

  useEffect(() => {
    setManual(null);
  }, [streaming]);

  if (text === '' && !streaming) return null;

  const label = streaming
    ? t('chat.reasoning.thinking')
    : t('chat.reasoning.done', { duration: formatDuration(thinkingMs) || '0ms' });

  return (
    <div className="min-w-0 max-w-full">
      <button
        type="button"
        onClick={() => setManual(!expanded)}
        aria-expanded={expanded}
        aria-label={expanded ? t('chat.reasoning.collapse') : t('chat.reasoning.expand')}
        className="flex cursor-pointer items-center gap-1.5 text-[13px] leading-5 text-[#81858C] transition-colors hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:text-[#F9FAFB]"
      >
        <Brain className="size-3.5 shrink-0" strokeWidth={1.6} />
        <span>{label}</span>
        {streaming ? (
          <span className="inline-block size-1.5 animate-pulse rounded-full bg-[#4176E6]" />
        ) : null}
        <ChevronDown
          className={cn('size-3 shrink-0 transition-transform', expanded && 'rotate-180')}
        />
      </button>
      {expanded ? (
        <div className="mt-0.5 max-h-64 overflow-y-auto whitespace-pre-wrap break-words pl-[22px] text-[13px] leading-5 text-[#61666B] dark:text-[#CFD3D6]">
          {text === '' ? '…' : text}
        </div>
      ) : null}
    </div>
  );
}

/** Ordered tool invocations with per-call duration and expandable details.
   While answering, the chain is open but only the latest three calls show and
   the earlier ones fold behind a toggle; once the turn settles the whole chain
   collapses behind its header until expanded on demand. */
function ToolChain({ tools, streaming }: { tools: AgentToolView[]; streaming: boolean }) {
  const { t } = useI18n();
  const [manual, setManual] = useState<boolean | null>(null);
  const [showAll, setShowAll] = useState(false);
  const expanded = manual ?? streaming;

  useEffect(() => {
    setManual(null);
    setShowAll(false);
  }, [streaming]);

  const running = tools.some((tool) => tool.status === 'running');
  const capped = streaming && !showAll && tools.length > 3;
  const visibleTools = capped ? tools.slice(-3) : tools;

  return (
    <div className="min-w-0 max-w-full">
      <button
        type="button"
        onClick={() => setManual(!expanded)}
        aria-expanded={expanded}
        aria-label={expanded ? t('chat.tools.collapse') : t('chat.tools.expand')}
        className="flex cursor-pointer items-center gap-1.5 text-[13px] leading-6 text-[#81858C] transition-colors hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:text-[#F9FAFB]"
      >
        <Wrench className="size-3.5 shrink-0" strokeWidth={1.6} />
        <span>
          {t('chat.tools.label')} · {tools.length}
        </span>
        {streaming && running ? (
          <Loader2 className="size-3 shrink-0 animate-spin text-[#4176E6] dark:text-[#7AAAFF]" />
        ) : null}
        <ChevronDown
          className={cn('size-3 shrink-0 transition-transform', expanded && 'rotate-180')}
        />
      </button>
      {expanded ? (
        <div className="mt-0.5 space-y-0.5">
          {streaming && tools.length > 3 ? (
            <button
              type="button"
              onClick={() => setShowAll((current) => !current)}
              className="flex cursor-pointer items-center gap-1 rounded-md py-0.5 text-[11px] leading-4 text-[#81858C] transition-colors hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:text-[#F9FAFB]"
            >
              <ChevronDown
                className={cn('size-3 shrink-0 transition-transform', !showAll && 'rotate-180')}
              />
              {showAll
                ? t('chat.tools.showLatest')
                : t('chat.tools.showEarlier', { count: tools.length - 3 })}
            </button>
          ) : null}
          {visibleTools.map((tool) => (
            <ToolCard key={tool.id} tool={tool} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ToolCard({ tool }: { tool: AgentToolView }) {
  const { t } = useI18n();
  const userHome = useUserHome();
  const [open, setOpen] = useState(false);
  const summary = shortenDisplayPaths(summarizeArgs(tool.args), userHome);
  const duration = formatDuration(tool.durationMs);

  // DSH tool row: one 24px line — 13px tool name, 2×2 dot, truncated summary,
  // trailing duration/state — with the details below when expanded. No card
  // chrome and no leading glyph.
  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-label={open ? t('chat.tool.collapse') : t('chat.tool.expand')}
        className="flex h-6 w-full cursor-pointer items-center gap-1.5 rounded-md text-left text-[13px] leading-6 transition-colors hover:bg-[var(--oteam-nav-hover)]"
      >
        <span className="shrink-0 text-[#0F1115] dark:text-[#F9FAFB]">{tool.name}</span>
        {summary !== '' ? (
          <>
            <span className="size-0.5 shrink-0 rounded-full bg-[#ADB2B8] dark:bg-[#81858C]" />
            <span className="min-w-0 flex-1 truncate text-[#81858C] dark:text-[#ADB2B8]">
              {summary}
            </span>
          </>
        ) : (
          <span className="flex-1" />
        )}
        {tool.status === 'running' ? (
          <span
            role="status"
            aria-label={t('chat.tool.running')}
            className="flex shrink-0 items-center gap-1 text-[11px] text-[#4176E6] dark:text-[#7AAAFF]"
          >
            <Loader2 className="size-3 animate-spin" />
            {t('chat.tool.running')}
          </span>
        ) : tool.status === 'error' ? (
          <span className="flex shrink-0 items-center gap-1 text-[11px] text-[#DF1419] dark:text-[#FF7A7A]">
            <XCircle className="size-3" />
            {duration === '' ? t('chat.tool.failed') : duration}
          </span>
        ) : (
          <span className="flex shrink-0 items-center gap-1 text-[11px] text-[#81858C] dark:text-[#ADB2B8]">
            <CheckCircle2 className="size-3 text-[#089446] dark:text-[#4ADE80]" />
            {duration}
          </span>
        )}
        <ChevronDown
          className={cn('size-3 shrink-0 text-[#ADB2B8] transition-transform dark:text-[#81858C]', open && 'rotate-180')}
        />
      </button>
      {open ? (
        <div className="space-y-2 pb-2 pl-0 pt-1">
          {tool.args !== undefined ? (
            <DetailBlock label={t('chat.tool.args')} value={tool.args} />
          ) : null}
          {tool.result !== undefined ? (
            <DetailBlock label={t('chat.tool.result')} value={tool.result} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function DetailBlock({ label, value }: { label: string; value: unknown }) {
  const userHome = useUserHome();
  return (
    <div className="min-w-0">
      <p className="mb-1 text-[11px] leading-4 text-[#81858C] dark:text-[#ADB2B8]">{label}</p>
      <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[#F9FAFB] px-3 py-2 font-mono text-[11px] leading-[18px] text-[#61666B] dark:bg-[#1B1B1C] dark:text-[#CFD3D6]">
        {shortenDisplayPaths(previewText(value), userHome)}
      </pre>
    </div>
  );
}

/** One-line hint taken from the most useful argument of a tool call. */
function summarizeArgs(args: unknown): string {
  if (args === undefined || args === null) return '';
  if (typeof args === 'string') return args;
  if (typeof args !== 'object') return String(args);
  const record = args as Record<string, unknown>;
  for (const key of ['command', 'cmd', 'path', 'file_path', 'filePath', 'pattern', 'query', 'url', 'script', 'name']) {
    const value = record[key];
    if (typeof value === 'string' && value !== '') return value;
  }
  return truncate(JSON.stringify(record) ?? '', 80);
}

/** Pretty JSON (or raw string) capped so one tool can never blow up the view. */
function previewText(value: unknown): string {
  if (typeof value === 'string') return truncate(value, 4000);
  try {
    return truncate(JSON.stringify(value, null, 2) ?? String(value), 4000);
  } catch {
    return String(value);
  }
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Turn timing statistics: total, thinking, tool time and first-token latency. */
function TimingFooter({ summary }: { summary?: AgentTurnSummary }) {
  const { t } = useI18n();
  if (summary === undefined || summary.durationMs === undefined) return null;
  const parts = [t('chat.timing.total', { duration: formatDuration(summary.durationMs) })];
  if (summary.thinkingMs !== undefined && summary.thinkingMs > 0) {
    parts.push(t('chat.timing.thinking', { duration: formatDuration(summary.thinkingMs) }));
  }
  if (summary.toolCount > 0) {
    parts.push(
      t('chat.timing.tools', {
        duration: formatDuration(summary.toolDurationMs),
        count: summary.toolCount,
      }),
    );
  }
  if (summary.firstTextMs !== undefined && summary.firstTextMs > 0) {
    parts.push(t('chat.timing.firstText', { duration: formatDuration(summary.firstTextMs) }));
  }
  return (
    <p className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] leading-4 text-[#ADB2B8] dark:text-[#81858C]">
      <Clock className="size-3 shrink-0" strokeWidth={1.6} />
      <span>{parts.join(' · ')}</span>
    </p>
  );
}
