'use client';

import { Chat, useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import {
  CirclePlus, MessageSquare, PanelLeft, Send, Settings, Square,
} from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import type { Agent, Conversation, Message, User } from '@oteam/shared';
import { OteamLockup } from '@/components/brand/oteam-lockup';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Markdown } from '@/components/chat/markdown';
import { SettingsDialog } from '@/components/settings/settings-dialog';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';
import { messageText } from '@/lib/message-text';
import { cn } from '@/lib/utils';
import { useChatSocket } from '@/lib/use-chat-socket';
import { useI18n } from '@/i18n';

interface ChatPanelProps {
  agents: Agent[];
  user: User | null;
  onLogout: () => void;
  onUserUpdated: (user: User) => void;
}

export function ChatPanel({
  agents,
  user,
  onLogout,
  onUserUpdated,
}: ChatPanelProps) {
  const { t, locale } = useI18n();
  const [agentId, setAgentId] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [history, setHistory] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const { events } = useChatSocket(conversationId);

  const agentIdRef = useRef(agentId);
  const conversationIdRef = useRef(conversationId);
  const localeRef = useRef(locale);
  agentIdRef.current = agentId;
  conversationIdRef.current = conversationId;
  localeRef.current = locale;

  const [chat] = useState(
    () =>
      new Chat({
        transport: new DefaultChatTransport({
          api: '/api/chat',
          body: () => ({
            agentId: agentIdRef.current,
            conversationId: conversationIdRef.current ?? undefined,
            token: getToken() ?? '',
            locale: localeRef.current,
          }),
        }),
        onFinish: () => void handleFinish(),
      }),
  );

  const { messages, status, error, stop, sendMessage, setMessages } = useChat({
    chat,
  });

  const streaming = status === 'streaming' || status === 'submitted';

  useEffect(() => {
    if (!agentId && agents.length > 0) {
      const preferred =
        agents.find((agent) => agent.slug === 'pi') ?? agents[0];
      setAgentId(preferred.id);
    }
  }, [agents, agentId]);

  useEffect(() => {
    api
      .conversations()
      .then(setConversations)
      .catch(() => undefined);
  }, []);

  // The browser tab shows the active conversation title.
  useEffect(() => {
    const active = conversations.find(
      (conversation) => conversation.id === conversationId,
    );
    document.title = active?.title ?? 'oteam';
  }, [conversationId, conversations]);

  useEffect(() => () => {
    document.title = 'oteam';
  }, []);

  async function refreshConversations(): Promise<string | null> {
    const list = await api.conversations().catch(() => [] as Conversation[]);
    setConversations(list);
    if (list.length > 0) {
      setConversationId(list[0].id);
      return list[0].id;
    }
    return null;
  }

  async function handleFinish(): Promise<void> {
    await refreshConversations();
  }

  async function selectConversation(id: string): Promise<void> {
    setConversationId(id);
    setMessages([]);
    const conversation = await api.conversation(id).catch(() => null);
    setHistory(conversation?.messages ?? []);
  }

  function startNewChat(): void {
    setConversationId(null);
    setHistory([]);
    setMessages([]);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!agentId || !input.trim()) return;
    void sendMessage({ text: input });
    setInput('');
  }

  const selectedAgent = agents.find((agent) => agent.id === agentId);

  return (
    <div className="flex h-screen">
      <aside
        className={cn(
          'flex shrink-0 flex-col overflow-hidden border-r bg-muted/30 transition-[width] duration-200 ease-out',
          collapsed ? 'w-14' : 'w-64',
        )}
      >
        {collapsed ? (
          <div className="flex h-[57px] shrink-0 items-center justify-center">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-label={t('chat.expandNav')}
              title={t('chat.expandNav')}
              className="flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]"
            >
              <PanelLeft className="size-5" strokeWidth={1.5} />
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 items-center justify-between gap-2 p-4">
            <div className="flex min-w-0 flex-col items-start gap-1.5">
              <OteamLockup className="oteam-sidebar-brand" />
              <p className="oteam-sidebar-slogan">让AI在企业里真干活</p>
            </div>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label={t('chat.collapseNav')}
              title={t('chat.collapseNav')}
              className="-mr-2 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]"
            >
              <PanelLeft className="size-5" strokeWidth={1.5} />
            </button>
          </div>
        )}

        <div className={collapsed ? 'flex shrink-0 justify-center py-2' : 'shrink-0 p-2'}>
          <Button
            variant={collapsed ? 'ghost' : 'outline'}
            size={collapsed ? 'icon' : 'default'}
            className={
              collapsed
                ? 'hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]'
                : 'w-full justify-center rounded-lg font-normal hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]'
            }
            onClick={startNewChat}
            aria-label={t('chat.newChat')}
            title={t('chat.newChat')}
          >
            <CirclePlus />
            {collapsed ? null : t('chat.newChat')}
          </Button>
        </div>

        {collapsed ? (
          <div className="flex flex-1 flex-col items-center gap-1 overflow-y-auto py-1">
            {conversations.map((conversation) => (
              <button
                key={conversation.id}
                type="button"
                onClick={() => void selectConversation(conversation.id)}
                aria-label={conversation.title}
                title={conversation.title}
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]',
                  conversation.id === conversationId &&
                    'bg-[var(--oteam-nav-hover)] text-[var(--oteam-nav-hover-foreground)]',
                )}
              >
                <MessageSquare className="size-4" />
              </button>
            ))}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-2 pb-2 pt-4">
            <div className="px-2 pb-2">
              <p className="text-sm font-normal text-muted-foreground">
                {t('chat.conversations')}
              </p>
            </div>
            <div className="space-y-1">
              {conversations.map((conversation) => (
                <button
                  key={conversation.id}
                  type="button"
                  onClick={() => void selectConversation(conversation.id)}
                  className={cn(
                    'group flex h-8 w-full cursor-pointer items-center gap-2 rounded-xl px-3 text-left text-xs transition-colors hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]',
                    conversation.id === conversationId &&
                      'bg-[var(--oteam-nav-hover)] text-[var(--oteam-nav-hover-foreground)]',
                  )}
                >
                  <ConversationTitle title={conversation.title} />
                  <span className="shrink-0 text-[11px] font-normal tabular-nums text-muted-foreground transition-opacity group-hover:opacity-80">
                    {relativeTime(conversation.updatedAt, locale)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div
          className={cn(
            'shrink-0',
            collapsed ? 'flex flex-col items-center py-2' : 'p-2',
          )}
        >
          {collapsed ? (
            <Button
              variant="ghost"
              size="icon"
              className="hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]"
              onClick={() => setSettingsOpen(true)}
              aria-label={t('settings.title')}
              title={t('settings.title')}
            >
              <Settings />
            </Button>
          ) : (
            <Button
              variant="ghost"
              className="w-full justify-start hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings /> {t('settings.title')}
            </Button>
          )}
        </div>
      </aside>

      <main className="flex flex-1 flex-col">
        <header className="flex items-center gap-2 border-b px-4 py-3">
          <span className="font-medium">{selectedAgent?.name ?? t('chat.selectAgent')}</span>
          <span className="text-sm text-muted-foreground">
            {selectedAgent?.description}
          </span>
        </header>

        <div className="flex-1 overflow-y-auto p-4">
          {/* 872px ≈ 60 个汉字（text-sm 14px）+ 气泡内边距 */}
          <div className="mx-auto max-w-[872px] space-y-4">
            {history.map((message) => (
              <Bubble
                key={message.id}
                role={message.role}
                content={message.content}
              />
            ))}
            {messages.map((message) => (
              <Bubble
                key={message.id}
                role={message.role}
                content={messageText(message)}
              />
            ))}
            {error ? (
              <p className="text-sm text-destructive">{error.message}</p>
            ) : null}
          </div>
        </div>

        <footer className="border-t p-4">
          <div className="mx-auto max-w-[872px]">
            <Card>
              <CardContent className="p-2">
                <form onSubmit={onSubmit} className="flex items-end gap-2">
                  <Textarea
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    placeholder={t('chat.inputPlaceholder', {
                      name: selectedAgent?.name ?? 'agent',
                    })}
                    className="min-h-[44px] resize-none"
                    rows={2}
                  />
                  {streaming ? (
                    <Button type="button" variant="outline" size="icon" onClick={stop}>
                      <Square />
                    </Button>
                  ) : (
                    <Button type="submit" size="icon" disabled={!input.trim() || !agentId}>
                      <Send />
                    </Button>
                  )}
                </form>
              </CardContent>
            </Card>
            <p className="mt-1 text-right text-xs text-muted-foreground">
              {streaming
                ? t('chat.generating')
                : t('chat.recentEvents', { count: events.length })}
            </p>
          </div>
        </footer>
      </main>

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        user={user}
        onUserUpdated={onUserUpdated}
        onLogout={onLogout}
      />
    </div>
  );
}

/** Truncated title that loops left on hover once it overflows. */
function ConversationTitle({ title }: { title: string }) {
  const measureRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [duration, setDuration] = useState(8);

  useEffect(() => {
    const element = measureRef.current;
    if (element === null) return undefined;
    const measure = (): void => {
      // Hidden on hover by group-hover, which would otherwise reset the state.
      if (element.clientWidth === 0) return;
      const overflows = element.scrollWidth > element.clientWidth + 1;
      setOverflow(overflows);
      if (overflows) {
        setDuration(Math.max(4, Math.round((element.scrollWidth + 24) / 40)));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [title]);

  return (
    <span className="relative min-w-0 flex-1 overflow-hidden">
      <span
        ref={measureRef}
        className={cn('block truncate font-normal', overflow && 'group-hover:hidden')}
      >
        {title}
      </span>
      {overflow ? (
        <span className="oteam-marquee-window hidden overflow-hidden group-hover:block">
          <span
            className="oteam-marquee flex w-max"
            style={{ animationDuration: `${duration}s` }}
          >
            <span className="whitespace-nowrap pr-6">{title}</span>
            <span aria-hidden="true" className="whitespace-nowrap pr-6">
              {title}
            </span>
          </span>
        </span>
      ) : null}
    </span>
  );
}

/** Compact relative time for the workspace list ("5分钟", "7天", "1个月"). */
function relativeTime(iso: string, locale: 'zh' | 'en', now = Date.now()): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 60) return locale === 'zh' ? '刚刚' : 'now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return locale === 'zh' ? `${minutes}分钟` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return locale === 'zh' ? `${hours}小时` : `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return locale === 'zh' ? `${days}天` : `${days}d`;
  const months = Math.floor(days / 30);
  if (months < 12) return locale === 'zh' ? `${months}个月` : `${months}mo`;
  return locale === 'zh' ? `${Math.floor(months / 12)}年` : `${Math.floor(months / 12)}y`;
}

function Bubble({
  role,
  content,
}: {
  role: string;
  content: string;
}) {
  const isUser = role === 'user';
  return (
    <div className={cn('flex', isUser ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-full rounded-lg px-4 py-2 text-sm',
          isUser ? 'whitespace-pre-wrap bg-primary text-primary-foreground' : 'bg-muted',
        )}
      >
        {isUser ? content : <Markdown content={content} />}
      </div>
    </div>
  );
}
