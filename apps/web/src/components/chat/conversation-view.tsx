'use client';

import { FileText } from 'lucide-react';
import {
  memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject,
} from 'react';
import type { UIMessage } from 'ai';
import type { Message } from '@oteam/shared';
import { AssistantTurn } from '@/components/chat/agent-trace';
import { DshCheck, DshCopy } from '@/components/chat/dsh-icons';
import type { PreviewTarget } from '@/components/chat/file-preview';
import { Markdown } from '@/components/chat/markdown';
import { viewFromHistoryMessage, viewFromParts } from '@/lib/agent-turn';
import {
  attachmentHttpUrl, formatAttachmentSize, isImageAttachment, parseMessageAttachments,
} from '@/lib/attachments';
import { copyText } from '@/lib/clipboard';
import { formatMessageTime } from '@/lib/message-meta';
import { messageText } from '@/lib/message-text';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

export type ConversationViewApi = {
  ensureRendered: (index: number) => void;
};

const INITIAL_BATCH = 40;
const PREPEND_BATCH = 40;
const PREPEND_THRESHOLD = 600;

type AssistantRowProps = {
  timestamp?: string;
  onFork?: () => void;
  workspaceId?: string | null;
  onPreviewFile?: (target: PreviewTarget) => void;
};

// Memoized rows: the view object is rebuilt only when the message itself
// changes, so stream deltas never re-parse history traces.
const HistoryAssistant = memo(function HistoryAssistant({
  message,
  ...rest
}: AssistantRowProps & { message: Message }) {
  const view = useMemo(() => viewFromHistoryMessage(message), [message]);
  return <AssistantTurn view={view} {...rest} />;
});

const LiveAssistant = memo(function LiveAssistant({
  message,
  isStreaming,
  ...rest
}: AssistantRowProps & { message: UIMessage; isStreaming: boolean }) {
  const parts = message.parts;
  const view = useMemo(
    () => viewFromParts(parts ?? [], isStreaming),
    [parts, isStreaming],
  );
  return <AssistantTurn view={view} {...rest} />;
});

const Bubble = memo(function Bubble({
  role,
  content,
  timestamp,
  maxWidth,
  anchorId,
  highlighted,
  workspaceId,
}: {
  role: string;
  content: string;
  timestamp?: string;
  maxWidth?: number;
  anchorId?: string;
  highlighted?: boolean;
  workspaceId?: string | null;
}) {
  const { t, locale } = useI18n();
  const [copied, setCopied] = useState(false);
  // DSH message content: user text sits in a soft blue 20px bubble capped at
  // min(70.2% of the content column, 82%) with time + copy underneath;
  // assistant prose is plain markdown.
  if (role !== 'user') {
    return (
      <div className="oteam-message min-w-0 max-w-full">
        <Markdown content={content} />
      </div>
    );
  }
  const parsed = parseMessageAttachments(content);
  const displayText = parsed.text;
  const attachments = parsed.attachments.map((attachment) => ({
    ...attachment,
    url: attachmentHttpUrl(attachment, workspaceId ?? null),
  }));
  const time = formatMessageTime(timestamp, locale);

  function copy(): void {
    void copyText(displayText).then((copied) => {
      if (!copied) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <div
      className="oteam-message flex scroll-mt-4 flex-col items-end"
      data-message-anchor={anchorId}
    >
      {attachments.length > 0 ? (
        <div className="mb-1.5 flex max-w-full flex-wrap justify-end gap-2">
          {attachments.map((attachment, index) => {
            const image = isImageAttachment(attachment);
            const card = (
              <>
                {image && attachment.url !== null ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={attachment.url}
                    alt={attachment.name}
                    loading="lazy"
                    className="size-24 rounded-xl object-cover"
                  />
                ) : (
                  <span className="flex max-w-[240px] items-center gap-2 rounded-xl border border-black/[0.06] bg-card px-2.5 py-2 text-left dark:border-white/10 dark:bg-[#2C2C2E]">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#F2F3F5] text-[#61666B] dark:bg-[#353638] dark:text-[#CFD3D6]">
                      <FileText className="size-4" strokeWidth={1.5} />
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="max-w-[170px] truncate text-[12px] leading-4 text-[#0F1115] dark:text-[#F9FAFB]">
                        {attachment.name}
                      </span>
                      <span className="mt-0.5 text-[11px] leading-4 text-[#81858C] dark:text-[#ADB2B8]">
                        {formatAttachmentSize(attachment.size)}
                      </span>
                    </span>
                  </span>
                )}
              </>
            );
            return attachment.url === null ? (
              <span key={`${attachment.name}-${index}`}>{card}</span>
            ) : (
              <a
                key={`${attachment.name}-${index}`}
                href={attachment.url}
                target="_blank"
                rel="noreferrer"
                title={attachment.name}
                className="cursor-pointer transition-opacity hover:opacity-90"
              >
                {card}
              </a>
            );
          })}
        </div>
      ) : null}
      {displayText !== '' ? (
        <div
          className={cn(
            'whitespace-pre-wrap break-words rounded-[20px] bg-[#EDF3FE] px-4 py-[10px] text-sm leading-[22px] text-[#0F1115] transition-shadow duration-300 dark:bg-[#2C2C2E] dark:text-[#F9FAFB]',
            highlighted && 'ring-2 ring-[#4176E6]/50',
          )}
          style={{ maxWidth: maxWidth === undefined ? '82%' : `min(82%, ${maxWidth}px)` }}
        >
          {displayText}
        </div>
      ) : null}
      <div className="mt-1 flex items-center gap-2 text-[11px] leading-4 text-[#ADB2B8] dark:text-[#81858C]">
        {time !== '' ? <span>{time}</span> : null}
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? t('chat.copiedMessage') : t('chat.copyMessage')}
          title={copied ? t('chat.copiedMessage') : t('chat.copyMessage')}
          className="flex cursor-pointer items-center text-[#81858C] transition-colors hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:text-[#F9FAFB]"
        >
          {copied ? <DshCheck size={14} /> : <DshCopy size={14} />}
        </button>
      </div>
    </div>
  );
});

/** One keep-mounted conversation column. Inactive entries stay in the DOM with
 * display:none so switching back never re-parses markdown or loses scroll state.
 * Long histories render only the newest batch; scrolling up prepends older ones. */
export const ConversationView = memo(function ConversationView({
  history,
  liveRows,
  liveMessages,
  isActive,
  isStreamingTail,
  contentWidth,
  workspaceId,
  highlightedMessageId,
  errorMessage,
  onFork,
  onPreviewFile,
  messageTime,
  registerActiveRoot,
  apiRef,
}: {
  history: Message[];
  liveRows: UIMessage[];
  liveMessages: UIMessage[] | null;
  isActive: boolean;
  isStreamingTail: boolean;
  contentWidth: number;
  workspaceId: string | null;
  highlightedMessageId: string | null;
  errorMessage: string | null;
  onFork?: (() => void) | undefined;
  onPreviewFile?: (target: PreviewTarget) => void;
  messageTime: (id: string) => string;
  registerActiveRoot: (element: HTMLDivElement | null) => void;
  apiRef: RefObject<ConversationViewApi | null>;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [renderedFrom, setRenderedFrom] = useState(() =>
    Math.max(0, history.length - INITIAL_BATCH),
  );
  const renderedFromRef = useRef(renderedFrom);
  renderedFromRef.current = renderedFrom;
  const lastHistoryRef = useRef(history);
  const prependRef = useRef<{ height: number; y: number } | null>(null);
  const activationGuardRef = useRef(false);

  // A replaced history reference (fetch write-back) resets the window to the
  // newest batch; a cache hit keeps the same reference and the same window.
  useLayoutEffect(() => {
    if (history !== lastHistoryRef.current) {
      lastHistoryRef.current = history;
      setRenderedFrom(Math.max(0, history.length - INITIAL_BATCH));
    }
  }, [history]);

  // Prepend compensation: Chrome's native scroll anchoring usually keeps the
  // viewport stable already; only correct when it did not (content-visibility
  // estimates can defeat it). Never disable overflow-anchor globally.
  useLayoutEffect(() => {
    const pending = prependRef.current;
    if (pending === null) return;
    prependRef.current = null;
    const expected = pending.y + (document.documentElement.scrollHeight - pending.height);
    if (Math.abs(window.scrollY - expected) > 1) window.scrollTo(0, expected);
  }, [renderedFrom]);

  useLayoutEffect(() => {
    if (!isActive) return undefined;
    registerActiveRoot(rootRef.current);
    // Skip the scroll events produced by the parent's position restore so a
    // saved near-top position does not immediately prepend a batch.
    activationGuardRef.current = true;
    const frame = window.requestAnimationFrame(() => {
      activationGuardRef.current = false;
    });
    return () => {
      window.cancelAnimationFrame(frame);
      registerActiveRoot(null);
    };
  }, [isActive, registerActiveRoot]);

  useEffect(() => {
    if (!isActive) return undefined;
    apiRef.current = {
      ensureRendered: (index: number) => {
        if (index < renderedFromRef.current) {
          setRenderedFrom(Math.max(0, index - 5));
        }
      },
    };
    return () => {
      apiRef.current = null;
    };
  }, [isActive, apiRef]);

  useEffect(() => {
    if (!isActive) return undefined;
    let frame: number | null = null;
    const onScroll = (): void => {
      if (frame !== null || activationGuardRef.current) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        if (activationGuardRef.current) return;
        if (window.scrollY < PREPEND_THRESHOLD && renderedFromRef.current > 0) {
          prependRef.current = {
            height: document.documentElement.scrollHeight,
            y: window.scrollY,
          };
          setRenderedFrom(Math.max(0, renderedFromRef.current - PREPEND_BATCH));
        }
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
    };
  }, [isActive]);

  const rows = liveMessages ?? liveRows;
  const bubbleMaxWidth = Math.round(contentWidth * 0.702);

  return (
    <div ref={rootRef} style={{ display: isActive ? undefined : 'none' }}>
      <div
        data-chat-content-width={contentWidth}
        className="mx-auto w-full min-w-0 space-y-4"
        style={{ maxWidth: contentWidth }}
      >
        {history.slice(renderedFrom).map((message) =>
          message.role === 'assistant' ? (
            <HistoryAssistant
              key={message.id}
              message={message}
              timestamp={message.createdAt}
              onFork={onFork}
              workspaceId={workspaceId}
              onPreviewFile={onPreviewFile}
            />
          ) : (
            <Bubble
              key={message.id}
              role={message.role}
              content={message.content}
              timestamp={message.createdAt}
              maxWidth={bubbleMaxWidth}
              anchorId={message.id}
              highlighted={highlightedMessageId === message.id}
              workspaceId={workspaceId}
            />
          ),
        )}
        {rows.map((message, index) =>
          message.role === 'assistant' ? (
            <LiveAssistant
              key={message.id}
              message={message}
              isStreaming={isStreamingTail && index === rows.length - 1}
              timestamp={messageTime(message.id)}
              onFork={onFork}
              workspaceId={workspaceId}
              onPreviewFile={onPreviewFile}
            />
          ) : (
            <Bubble
              key={message.id}
              role={message.role}
              content={messageText(message)}
              timestamp={messageTime(message.id)}
              maxWidth={bubbleMaxWidth}
              anchorId={message.id}
              highlighted={highlightedMessageId === message.id}
              workspaceId={workspaceId}
            />
          ),
        )}
        {errorMessage !== null ? (
          <p className="text-sm text-destructive">{errorMessage}</p>
        ) : null}
      </div>
    </div>
  );
});