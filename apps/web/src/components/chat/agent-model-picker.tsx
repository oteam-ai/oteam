'use client';

import { Check, ChevronDown, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AcpModelsResponse, Agent } from '@oteam/shared';
import type { ModelOptionGroup } from '@/components/chat/model-picker';
import { getAgentLogo } from '@/lib/agent-logo';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

interface VariantOption {
  value: string;
  level: string;
  rawName: string;
}

interface BaseModelEntry {
  key: string;
  baseName: string;
  badge?: string;
  reasoning?: boolean;
  agentId: string;
  agentAdapter: Agent['adapter'];
  variants: VariantOption[];
}

interface ProviderSourceSection {
  key: string;
  name: string;
  logo: string | null;
  isAcp: boolean;
  loading?: boolean;
  agentId: string;
  entries: BaseModelEntry[];
}

interface AgentModelPickerProps {
  agents: Agent[];
  agentId: string;
  onSelectAgent: (agentId: string) => void;
  piModelGroups: ModelOptionGroup[];
  piModelKey: string;
  onSelectPiModel: (value: string) => void;
  acpModelsByAgent: Record<string, AcpModelsResponse | undefined>;
  acpModelByAgent: Record<string, string | undefined>;
  onSelectAcpModel: (agentId: string, value: string) => void;
  disabled?: boolean;
}

const THINKING_LEVEL_REGEX = /\s*\((Minimal|Low|Medium|High|XHigh|Extra|Max)\)\s*$/i;
const LEVEL_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'extra', 'max'];

function splitThinkingLevel(name: string): { baseName: string; level: string | null } {
  const match = THINKING_LEVEL_REGEX.exec(name.trim());
  if (!match) return { baseName: name.trim(), level: null };
  return {
    baseName: name.slice(0, match.index).trim(),
    level: match[1],
  };
}

function splitReleaseBadge(name: string): { label: string; badge?: string } {
  const match = /^(.*?)[\s_-]+(\d{4})$/.exec(name.trim());
  if (!match) return { label: name };
  return { label: match[1], badge: match[2] };
}

function levelRank(level: string): number {
  const idx = LEVEL_ORDER.indexOf(level.toLowerCase());
  return idx === -1 ? 99 : idx;
}

/**
 * Restores oteam's original provider-grouped frosted-glass model picker style
 * while seamlessly listing both Pi API providers and enabled ACP agents by
 * source, plus an inline Thinking Level panel when a model exposes variants.
 */
export function AgentModelPicker({
  agents,
  agentId,
  onSelectAgent,
  piModelGroups,
  piModelKey,
  onSelectPiModel,
  acpModelsByAgent,
  acpModelByAgent,
  onSelectAcpModel,
  disabled,
}: AgentModelPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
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

  const piAgent = agents.find((a) => a.adapter === 'pi') ?? agents.find((a) => a.adapter !== 'acp');
  const acpAgents = useMemo(() => agents.filter((a) => a.adapter === 'acp'), [agents]);
  const activeAgent = agents.find((a) => a.id === agentId) ?? piAgent ?? agents[0];

  const sections = useMemo<ProviderSourceSection[]>(() => {
    const result: ProviderSourceSection[] = [];

    // 1. Original Pi provider-grouped sections (OpenAI, Anthropic, DeepSeek, etc.)
    if (piAgent) {
      for (const group of piModelGroups) {
        if (group.models.length === 0) continue;
        const entries: BaseModelEntry[] = group.models.map((m) => {
          const { label, badge } = splitReleaseBadge(m.name);
          const value = `${group.key}/${m.id}`;
          return {
            key: `pi::${value}`,
            baseName: label,
            badge,
            reasoning: m.reasoning,
            agentId: piAgent.id,
            agentAdapter: piAgent.adapter,
            variants: [{ value, level: '', rawName: m.name }],
          };
        });
        result.push({
          key: `pi-group::${group.key}`,
          name: group.name,
          logo: group.logo || null,
          isAcp: false,
          agentId: piAgent.id,
          entries,
        });
      }
    }

    // 2. Enabled ACP agent sections, grouped by each ACP source
    for (const acpAgent of acpAgents) {
      const acpData = acpModelsByAgent[acpAgent.id];
      const logo = getAgentLogo(acpAgent);
      const grouped = new Map<string, BaseModelEntry>();

      for (const m of acpData?.models ?? []) {
        if (m.thoughtConfigId && m.thoughtLevels && m.thoughtLevels.length > 0) {
          const key = `acp::${acpAgent.id}::${m.modelId}`;
          grouped.set(key, {
            key,
            baseName: m.name,
            agentId: acpAgent.id,
            agentAdapter: 'acp',
            variants: m.thoughtLevels
              .map((lvl) => ({
                value: `acp:${acpAgent.slug}/${m.modelId}::${m.thoughtConfigId}=${lvl.value}`,
                level: lvl.name,
                rawName: `${m.name} (${lvl.name})`,
              }))
              .sort((a, b) => levelRank(a.level) - levelRank(b.level)),
          });
        } else {
          const { baseName, level } = splitThinkingLevel(m.name);
          const key = `acp::${acpAgent.id}::${baseName}`;
          const value = `acp:${acpAgent.slug}/${m.modelId}`;
          const variant: VariantOption = { value, level: level ?? '', rawName: m.name };
          const existing = grouped.get(key);
          if (existing) {
            existing.variants.push(variant);
            existing.variants.sort((a, b) => levelRank(a.level) - levelRank(b.level));
          } else {
            grouped.set(key, {
              key,
              baseName,
              agentId: acpAgent.id,
              agentAdapter: 'acp',
              variants: [variant],
            });
          }
        }
      }

      result.push({
        key: `acp-group::${acpAgent.id}`,
        name: acpAgent.name,
        logo,
        isAcp: true,
        loading: acpData === undefined,
        agentId: acpAgent.id,
        entries: Array.from(grouped.values()),
      });
    }

    return result;
  }, [piAgent, piModelGroups, acpAgents, acpModelsByAgent]);

  const activeValue = useMemo(() => {
    if (!activeAgent) return '';
    return activeAgent.adapter === 'acp'
      ? (acpModelByAgent[activeAgent.id] ?? '')
      : piModelKey;
  }, [activeAgent, acpModelByAgent, piModelKey]);

  const selectedEntry = useMemo(() => {
    for (const sec of sections) {
      if (sec.agentId !== activeAgent?.id) continue;
      for (const entry of sec.entries) {
        if (entry.variants.some((v) => v.value === activeValue)) {
          return { section: sec, entry };
        }
      }
    }
    return null;
  }, [sections, activeAgent, activeValue]);

  const activeVariant = selectedEntry?.entry.variants.find((v) => v.value === activeValue);
  const hasThinkingLevels = Boolean(
    selectedEntry &&
      selectedEntry.entry.variants.length > 1 &&
      selectedEntry.entry.variants.some((v) => v.level !== ''),
  );

  const hasAnyOptions = sections.length > 0;

  const triggerText = useMemo(() => {
    if (selectedEntry) {
      return {
        label: selectedEntry.entry.baseName,
        badge: selectedEntry.entry.badge,
        effort: activeVariant?.level || (selectedEntry.entry.reasoning ? t('chat.effort.high') : ''),
        title: `${selectedEntry.section.name} · ${activeVariant?.rawName ?? selectedEntry.entry.baseName}`,
      };
    }
    if (activeAgent?.adapter === 'acp') {
      return {
        label: activeAgent.name,
        badge: undefined,
        effort: '',
        title: activeAgent.name,
      };
    }
    return {
      label: t('chat.noModels'),
      badge: undefined,
      effort: '',
      title: undefined,
    };
  }, [selectedEntry, activeVariant, activeAgent, t]);

  const handleSelectEntry = (entry: BaseModelEntry) => {
    if (entry.agentId !== agentId) {
      onSelectAgent(entry.agentId);
    }
    const matchingLevel = activeVariant?.level
      ? entry.variants.find(
          (v) => v.level.toLowerCase() === activeVariant.level.toLowerCase(),
        )
      : undefined;
    const chosen = matchingLevel ?? entry.variants[0];
    if (!chosen) return;

    if (entry.agentAdapter === 'acp') {
      onSelectAcpModel(entry.agentId, chosen.value);
    } else {
      onSelectPiModel(chosen.value);
    }
    if (entry.variants.length <= 1) {
      setOpen(false);
      triggerRef.current?.focus();
    }
  };

  const handleSelectVariant = (entry: BaseModelEntry, variant: VariantOption) => {
    if (entry.agentId !== agentId) {
      onSelectAgent(entry.agentId);
    }
    if (entry.agentAdapter === 'acp') {
      onSelectAcpModel(entry.agentId, variant.value);
    } else {
      onSelectPiModel(variant.value);
    }
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled || !hasAnyOptions}
        onClick={() => setOpen((current) => !current)}
        aria-label={t('chat.model')}
        aria-haspopup="menu"
        aria-expanded={open}
        title={triggerText.title}
        className="flex h-7 min-w-0 max-w-[52vw] cursor-pointer items-center gap-1 rounded-[8px] py-0 pl-2 pr-1 text-[13px] leading-5 text-[#61666B] transition-colors hover:bg-[rgba(38,49,72,0.06)] disabled:cursor-default sm:max-w-[360px] dark:text-[#CFD3D6] dark:hover:bg-white/[0.08]"
      >
        <span className="min-w-0 flex-1 truncate">{triggerText.label}</span>
        {triggerText.badge ? (
          <span className="shrink-0 rounded-full bg-[rgba(65,118,230,0.10)] px-2 py-[1px] text-[11px] font-medium leading-[17px] text-[#4176E6] dark:bg-[rgba(122,170,255,0.14)] dark:text-[#7AAAFF]">
            {triggerText.badge}
          </span>
        ) : null}
        {triggerText.effort ? (
          <span className="shrink-0 text-[#ADB2B8] dark:text-[#81858C]">
            {triggerText.effort}
          </span>
        ) : null}
        <ChevronDown
          className={cn(
            'size-3 shrink-0 text-[#ADB2B8] transition-transform dark:text-[#81858C]',
            open && 'rotate-180',
          )}
        />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label={t('chat.model')}
          className={cn(
            'absolute bottom-full right-0 z-50 mb-1 flex overflow-hidden rounded-2xl bg-[rgba(248,249,250,0.72)] p-1 shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)] backdrop-blur-[40px] backdrop-saturate-150 dark:bg-[rgba(67,69,74,0.72)] dark:shadow-[0_0_0_0.5px_rgba(255,255,255,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)]',
            hasThinkingLevels
              ? 'min-w-[360px] max-w-[min(460px,calc(100vw-2rem))]'
              : 'min-w-[240px] max-w-[360px]',
          )}
        >
          {/* Main column: grouped by provider source */}
          <div className="max-h-72 min-w-0 flex-1 overflow-y-auto">
            {sections.map((section) => (
              <div key={section.key} className="pb-1 last:pb-0">
                <div className="flex items-center gap-1.5 px-2 pb-1 pt-2 text-[11px] leading-[15px] text-[#81858C] dark:text-[#ADB2B8]">
                  {section.logo ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={section.logo}
                      alt=""
                      className="size-3.5 shrink-0 rounded-sm object-contain"
                    />
                  ) : null}
                  <span className="truncate">{section.name}</span>
                  {section.isAcp ? (
                    <span className="ml-auto shrink-0 rounded-full bg-[rgba(65,118,230,0.10)] px-1.5 py-[0.5px] text-[10px] font-medium text-[#4176E6] dark:bg-[rgba(122,170,255,0.14)] dark:text-[#7AAAFF]">
                      ACP
                    </span>
                  ) : null}
                </div>

                {section.loading ? (
                  <div className="flex items-center gap-1.5 px-2 py-1.5 text-[12px] text-[#81858C] dark:text-[#ADB2B8]">
                    <Loader2 className="size-3 animate-spin" />
                    <span>{t('chat.acpLoadingModels')}</span>
                  </div>
                ) : section.entries.length === 0 ? (
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={section.agentId === agentId}
                    onClick={() => {
                      onSelectAgent(section.agentId);
                      setOpen(false);
                      triggerRef.current?.focus();
                    }}
                    className="flex min-h-[34px] w-full cursor-pointer items-center gap-2 rounded-[12px] px-2 py-1.5 text-left text-[13px] leading-5 text-[#0F1115] transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:text-[#F9FAFB] dark:hover:bg-white/[0.08]"
                  >
                    <span className="min-w-0 flex-1 truncate">{section.name}</span>
                    {section.agentId === agentId ? (
                      <Check className="ml-1 size-3.5 shrink-0" />
                    ) : null}
                  </button>
                ) : (
                  section.entries.map((entry) => {
                    const isSelected =
                      entry.agentId === agentId &&
                      entry.variants.some((v) => v.value === activeValue);
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isSelected}
                        onClick={() => handleSelectEntry(entry)}
                        className="flex min-h-[34px] w-full cursor-pointer items-center gap-2 rounded-[12px] px-2 py-1.5 text-left text-[13px] leading-5 text-[#0F1115] transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:text-[#F9FAFB] dark:hover:bg-white/[0.08]"
                      >
                        <span className="min-w-0 flex-1 truncate">{entry.baseName}</span>
                        {entry.badge ? (
                          <span className="shrink-0 rounded-full bg-[rgba(65,118,230,0.10)] px-2 py-[1px] text-[11px] font-medium leading-[17px] text-[#4176E6] dark:bg-[rgba(122,170,255,0.14)] dark:text-[#7AAAFF]">
                            {entry.badge}
                          </span>
                        ) : null}
                        {entry.reasoning ? (
                          <span className="shrink-0 text-[11px] leading-[17px] text-[#ADB2B8] dark:text-[#81858C]">
                            {t('chat.effort.high')}
                          </span>
                        ) : null}
                        {isSelected ? <Check className="ml-1 size-3.5 shrink-0" /> : null}
                      </button>
                    );
                  })
                )}
              </div>
            ))}
            {sections.length === 0 ? (
              <p className="px-2 py-2 text-[13px] leading-5 text-[#81858C] dark:text-[#ADB2B8]">
                {t('chat.noModels')}
              </p>
            ) : null}
          </div>

          {/* Right column: Thinking Level (only when selected model has variants) */}
          {hasThinkingLevels && selectedEntry ? (
            <div className="ml-1 flex w-[124px] shrink-0 flex-col border-l border-black/[0.06] pl-1 dark:border-white/[0.08]">
              <div className="px-2 pb-1 pt-2 text-[11px] leading-[15px] text-[#81858C] dark:text-[#ADB2B8]">
                {t('chat.thinkingLevel')}
              </div>
              <div className="flex flex-col">
                {selectedEntry.entry.variants.map((variant) => {
                  const isCurrent =
                    selectedEntry.entry.agentId === agentId && variant.value === activeValue;
                  return (
                    <button
                      key={variant.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isCurrent}
                      onClick={() => handleSelectVariant(selectedEntry.entry, variant)}
                      className="flex min-h-[32px] w-full cursor-pointer items-center justify-between gap-1 rounded-[10px] px-2 py-1 text-left text-[12px] leading-5 text-[#0F1115] transition-colors hover:bg-[rgba(38,49,72,0.06)] dark:text-[#F9FAFB] dark:hover:bg-white/[0.08]"
                    >
                      <span className="truncate">{variant.level || 'Default'}</span>
                      {isCurrent ? <Check className="size-3.5 shrink-0" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
