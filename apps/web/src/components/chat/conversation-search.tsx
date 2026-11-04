'use client';

import type { Conversation } from '@oteam/shared';
import { useEffect, useRef } from 'react';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { DshCloseFill, DshSearch } from '@/components/chat/dsh-icons';

interface SearchInputProps {
  value: string;
  pending: boolean;
  onChange: (value: string) => void;
  onClose: () => void;
}

/** Inline search field that replaces the section header's label + actions. */
export function ConversationSearchInput({
  value,
  pending,
  onChange,
  onClose,
}: SearchInputProps) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <div className="flex h-[30px] w-full items-center gap-0 rounded-xl border-[0.5px] border-[#D6D9DE] bg-transparent pr-1 dark:border-[#43454A]">
      <span className="inline-flex size-7 shrink-0 items-center justify-center text-[#81858C] dark:text-[#ADB2B8]">
        <DshSearch size={14} />
      </span>
      <input
        ref={inputRef}
        type="text"
        value={value}
        placeholder={t('chat.searchPlaceholder')}
        maxLength={100}
        aria-label={t('chat.searchSessions')}
        aria-busy={pending}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          onClose();
        }}
        className="h-full min-w-0 flex-1 border-0 bg-transparent text-[13px] leading-[18px] text-foreground outline-none placeholder:text-[#ADB2B8] dark:placeholder:text-[#81858C] focus:outline-none focus-visible:ring-0"
      />
      <button
        type="button"
        aria-label={t('chat.clearSearch')}
        title={t('chat.clearSearch')}
        onClick={onClose}
        className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[#81858C] transition-colors hover:bg-black/[0.06] hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:bg-white/10 dark:hover:text-[#F9FAFB]"
      >
        <DshCloseFill size={14} />
      </button>
    </div>
  );
}

interface SearchResultsProps {
  query: string;
  pending: boolean;
  results: Conversation[];
  activeId: string | null;
  onSelect: (conversation: Conversation) => void;
}

/** Search result rows: conversation title plus its workspace as the subtitle. */
export function ConversationSearchResults({
  query,
  pending,
  results,
  activeId,
  onSelect,
}: SearchResultsProps) {
  const { t } = useI18n();

  if (query.trim() === '') return null;

  return (
    <div role="tree" aria-label={t('chat.searchSessions')} className="space-y-0.5">
      {results.map((conversation) => {
        const workspaceName = conversation.workspace?.name ?? t('chat.ungrouped');
        return (
          <button
            key={conversation.id}
            type="button"
            role="treeitem"
            aria-selected={conversation.id === activeId}
            onClick={() => onSelect(conversation)}
            className={cn(
              'flex min-h-[48px] w-full cursor-pointer flex-col items-stretch rounded-2xl px-2 py-1 text-left transition-colors hover:bg-[var(--oteam-nav-hover)]',
              conversation.id === activeId && 'bg-[var(--oteam-nav-hover)]',
              conversation.archived === true && 'opacity-70',
            )}
          >
            <span className="truncate text-sm leading-5 text-[#0F1115] dark:text-[#F9FAFB]">
              {conversation.title}
            </span>
            <span className="mt-0.5 truncate pl-0 text-xs leading-[17px] text-[#81858C] dark:text-[#ADB2B8]">
              {workspaceName}
            </span>
          </button>
        );
      })}
      {pending ? (
        <p className="px-2 py-2 text-xs leading-5 text-[#81858C] dark:text-[#ADB2B8]">
          {t('chat.searching')}
        </p>
      ) : null}
      {!pending && results.length === 0 ? (
        <p className="px-2 py-2 text-xs leading-5 text-[#81858C] dark:text-[#ADB2B8]">
          {t('chat.searchNoMatches')}
        </p>
      ) : null}
    </div>
  );
}
