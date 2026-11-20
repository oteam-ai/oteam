'use client';

import { Check, Search, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SkillSummary } from '@oteam/shared';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

export interface SkillPickerProps {
  /** 全部可访问技能（api.skills('all') 的结果）。 */
  skills: SkillSummary[];
  agentId: string;
  /** 手动为本 agent 勾选的 skill id。 */
  value: string[];
  onChange: (skillIds: string[]) => void;
  /** 本 agent 预设/发布技能中被手动取消勾选的 skill id。 */
  excluded: string[];
  onExcludedChange: (skillIds: string[]) => void;
  /** 打开技能管理弹窗。 */
  onManage: () => void;
  disabled?: boolean;
  /** 最近一次技能列表加载失败时展示错误提示（纯 UI 提示，不影响选择）。 */
  loadFailed?: boolean;
}

/** Whether the agent receives this skill without a composer selection. */
function isAutomatic(skill: SkillSummary, agentId: string): boolean {
  return (
    skill.publishedAgentIds.includes(agentId) || skill.agentIds.includes(agentId)
  );
}

/**
 * Composer skill selector. Skills published to the agent globally or enabled
 * as a personal preset start checked but can be unchecked for the current
 * agent; every other accessible skill toggles the same way. Both the manual
 * selection and the preset exclusions are controlled by the chat panel and
 * persisted there, per agent.
 */
export function SkillPicker({
  skills,
  agentId,
  value,
  onChange,
  excluded,
  onExcludedChange,
  onManage,
  disabled = false,
  loadFailed = false,
}: SkillPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  const automaticSkills = useMemo(
    () => skills.filter((skill) => isAutomatic(skill, agentId)),
    [skills, agentId],
  );
  const manualSkills = useMemo(
    () => skills.filter((skill) => !isAutomatic(skill, agentId)),
    [skills, agentId],
  );
  // Badge count: presets not unchecked plus manual selections, accessible only.
  const activeCount = useMemo(() => {
    const excludedSet = new Set(excluded);
    const ids = new Set(
      automaticSkills.filter((skill) => !excludedSet.has(skill.id)).map((skill) => skill.id),
    );
    const accessible = new Set(skills.map((skill) => skill.id));
    for (const id of value) {
      if (accessible.has(id)) ids.add(id);
    }
    return ids.size;
  }, [automaticSkills, skills, value, excluded]);

  const normalizedQuery = query.trim().toLowerCase();
  const matches = (skill: SkillSummary): boolean =>
    normalizedQuery === '' ||
    skill.name.toLowerCase().includes(normalizedQuery) ||
    skill.description.toLowerCase().includes(normalizedQuery) ||
    skill.tags.some((tag) => tag.toLowerCase().includes(normalizedQuery));
  const visibleAutomatic = automaticSkills.filter(matches);
  const visibleManual = manualSkills.filter(matches);
  const filteredEmpty = visibleAutomatic.length === 0 && visibleManual.length === 0;

  function toggle(skill: SkillSummary): void {
    const next = value.includes(skill.id)
      ? value.filter((id) => id !== skill.id)
      : [...value, skill.id];
    onChange(Array.from(new Set(next)));
  }

  function toggleExclusion(skill: SkillSummary): void {
    const next = excluded.includes(skill.id)
      ? excluded.filter((id) => id !== skill.id)
      : [...excluded, skill.id];
    onExcludedChange(Array.from(new Set(next)));
  }

  function close(): void {
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled || agentId === ''}
        onClick={() => {
          if (!open) setQuery('');
          setOpen(!open);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('chat.skills')}
        title={t('chat.skills')}
        className="flex h-7 cursor-pointer items-center gap-1 rounded-[8px] px-2 text-[13px] font-medium leading-5 text-[#61666B] transition-colors hover:bg-[rgba(38,49,72,0.06)] disabled:cursor-default disabled:opacity-50 dark:text-[#CFD3D6] dark:hover:bg-white/[0.08]"
      >
        <Sparkles className="size-3.5 shrink-0" strokeWidth={1.8} />
        {activeCount > 0 ? (
          <span className="rounded-full bg-[rgba(65,118,230,0.10)] px-1.5 py-[1px] text-[11px] font-medium leading-[17px] text-[#4176E6] dark:bg-[rgba(122,170,255,0.14)] dark:text-[#7AAAFF]">
            {activeCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="absolute bottom-full left-0 z-50 mb-1 w-[320px] max-w-[calc(100vw-2rem)] rounded-2xl border bg-popover p-2 text-popover-foreground shadow-lg">
          <div className="relative mb-1.5">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-[#ADB2B8] dark:text-[#81858C]" />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t('chat.skillsSearch')}
              placeholder={t('chat.skillsSearch')}
              className="h-8 w-full rounded-[10px] bg-[#F2F3F5] pl-7 pr-2 text-[13px] text-[#0F1115] outline-none placeholder:text-[#ADB2B8] dark:bg-[#353638] dark:text-[#F9FAFB] dark:placeholder:text-[#81858C]"
            />
          </div>
          <div
            role="listbox"
            aria-label={t('chat.skills')}
            aria-multiselectable="true"
            className="max-h-72 overflow-y-auto"
          >
            {filteredEmpty ? (
              <div className="px-2 py-3 text-[12px] leading-5 text-[#81858C] dark:text-[#ADB2B8]">
                <p>{t('chat.skillsNone')}</p>
                {skills.length === 0 && loadFailed ? (
                  <p className="mt-1 text-[#DF1419] dark:text-[#FF7A7A]">
                    {t('chat.skillsLoadFailed')}
                  </p>
                ) : null}
              </div>
            ) : (
              <>
                {visibleAutomatic.length > 0 ? (
                  <SkillGroup title={t('chat.skillsAuto')}>
                    {visibleAutomatic.map((skill) => (
                      <SkillOption
                        key={skill.id}
                        skill={skill}
                        checked={!excluded.includes(skill.id)}
                        onToggle={() => toggleExclusion(skill)}
                        badge={
                          skill.publishedAgentIds.includes(agentId)
                            ? t('chat.skillsGlobal')
                            : t('chat.skillsPreset')
                        }
                      />
                    ))}
                  </SkillGroup>
                ) : null}
                {visibleManual.length > 0 ? (
                  <SkillGroup title={t('chat.skillsManual')}>
                    {visibleManual.map((skill) => (
                      <SkillOption
                        key={skill.id}
                        skill={skill}
                        checked={value.includes(skill.id)}
                        onToggle={() => toggle(skill)}
                      />
                    ))}
                  </SkillGroup>
                ) : null}
              </>
            )}
          </div>
          <div className="mt-1 border-t border-black/[0.06] pt-1 dark:border-white/10">
            <button
              type="button"
              onClick={() => {
                close();
                onManage();
              }}
              className="flex h-8 w-full cursor-pointer items-center rounded-[10px] px-2 text-left text-[13px] leading-5 text-[#0F1115] transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:text-[#F9FAFB] dark:hover:bg-white/[0.08]"
            >
              <Sparkles className="mr-1.5 size-3.5 shrink-0 text-[#81858C] dark:text-[#ADB2B8]" />
              {t('chat.skillsManage')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Group heading inside the skill listbox. */
function SkillGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="pb-1 last:pb-0">
      <p className="px-2 pb-1 pt-2 text-[11px] leading-[15px] text-[#81858C] dark:text-[#ADB2B8]">
        {title}
      </p>
      {children}
    </div>
  );
}

/** One skill row: a toggleable checkbox with an optional preset badge. */
function SkillOption({
  skill,
  checked,
  badge,
  onToggle,
}: {
  skill: SkillSummary;
  checked: boolean;
  badge?: string;
  onToggle?: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={checked}
      onClick={onToggle}
      title={skill.description}
      className="flex min-h-[34px] w-full cursor-pointer items-center gap-2 rounded-[12px] px-2 py-1.5 text-left text-[13px] leading-5 text-[#0F1115] transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:text-[#F9FAFB] dark:hover:bg-white/[0.08]"
    >
      <span
        aria-hidden="true"
        className={cn(
          'grid size-4 shrink-0 place-items-center rounded-[5px] border transition-colors',
          checked
            ? 'border-[#4176E6] bg-[#4176E6] text-white dark:border-[#7AAAFF] dark:bg-[#7AAAFF] dark:text-[#0F1115]'
            : 'border-[#C9CDD2] bg-transparent dark:border-[#5A5D63]',
        )}
      >
        {checked ? <Check className="size-3" strokeWidth={2.5} /> : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{skill.name}</span>
        {skill.description !== '' ? (
          <span className="truncate text-[11px] leading-4 text-[#81858C] dark:text-[#ADB2B8]">
            {skill.description}
          </span>
        ) : null}
      </span>
      {badge !== undefined ? (
        <span className="shrink-0 rounded-full bg-[rgba(65,118,230,0.10)] px-2 py-[1px] text-[11px] font-medium leading-[17px] text-[#4176E6] dark:bg-[rgba(122,170,255,0.14)] dark:text-[#7AAAFF]">
          {badge}
        </span>
      ) : null}
    </button>
  );
}
