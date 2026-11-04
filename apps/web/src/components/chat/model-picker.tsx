'use client';

import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

export interface ModelOptionGroup {
  key: string;
  name: string;
  logo: string;
  models: { id: string; name: string; reasoning?: boolean }[];
}

interface ModelPickerProps {
  groups: ModelOptionGroup[];
  value: string;
  onChange: (value: string) => void;
}

type ModelOption = ModelOptionGroup['models'][number];

function findModel(
  groups: ModelOptionGroup[],
  value: string,
): { group: ModelOptionGroup; model: ModelOption } | null {
  const slash = value.indexOf('/');
  if (slash <= 0) return null;
  const providerKey = value.slice(0, slash);
  const modelId = value.slice(slash + 1);
  const group = groups.find((item) => item.key === providerKey);
  if (!group) return null;
  const model = group.models.find((item) => item.id === modelId);
  if (!model) return null;
  return { group, model };
}

/**
 * Split a trailing release marking ("...-1017") off the display name so the
 * composer can render it as the small info tag, like the reference composer.
 */
function displayName(name: string): { label: string; badge?: string } {
  const match = /^(.*?)[\s_-]+(\d{4})$/.exec(name.trim());
  if (!match) return { label: name };
  return { label: match[1], badge: match[2] };
}

/** Model selector for the chat composer; options come from configured providers. */
export function ModelPicker({ groups, value, onChange }: ModelPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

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

  const selected = findModel(groups, value);
  const hasOptions = groups.some((group) => group.models.length > 0);
  const name = selected ? displayName(selected.model.name) : null;

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        disabled={!hasOptions}
        onClick={() => setOpen((current) => !current)}
        aria-label={t('chat.model')}
        aria-haspopup="menu"
        aria-expanded={open}
        title={selected ? `${selected.group.name} · ${selected.model.name}` : undefined}
        className="flex h-7 min-w-0 max-w-[52vw] cursor-pointer items-center gap-1 rounded-[8px] py-0 pl-2 pr-1 text-[13px] leading-5 text-[#61666B] transition-colors hover:bg-[rgba(38,49,72,0.06)] disabled:cursor-default sm:max-w-[360px] dark:text-[#CFD3D6] dark:hover:bg-white/[0.08]"
      >
        <span className="min-w-0 flex-1 truncate">
          {name ? name.label : t('chat.noModels')}
        </span>
        {name?.badge ? (
          <span className="shrink-0 rounded-full bg-[rgba(65,118,230,0.10)] px-2 py-[1px] text-[11px] font-medium leading-[17px] text-[#4176E6] dark:bg-[rgba(122,170,255,0.14)] dark:text-[#7AAAFF]">
            {name.badge}
          </span>
        ) : null}
        {selected?.model.reasoning ? (
          <span className="shrink-0 text-[#ADB2B8] dark:text-[#81858C]">
            {t('chat.effort.high')}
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
          className="absolute bottom-full right-0 z-50 mb-1 min-w-[240px] max-w-[360px] rounded-2xl bg-[rgba(248,249,250,0.72)] p-1 shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)] backdrop-blur-[40px] backdrop-saturate-150 dark:bg-[rgba(67,69,74,0.72)] dark:shadow-[0_0_0_0.5px_rgba(255,255,255,0.06),0_3px_8px_rgba(0,0,0,0.04),0_0_20px_rgba(0,0,0,0.05)]"
        >
          <div className="max-h-72 overflow-y-auto">
            {groups.map((group) => (
              <div key={group.key} className="pb-1 last:pb-0">
                <div className="flex items-center gap-1.5 px-2 pb-1 pt-2 text-[11px] leading-[15px] text-[#81858C] dark:text-[#ADB2B8]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={group.logo} alt="" className="size-3.5 shrink-0 rounded-sm object-contain" />
                  <span className="truncate">{group.name}</span>
                </div>
                {group.models.map((model) => {
                  const modelValue = `${group.key}/${model.id}`;
                  const isSelected = modelValue === value;
                  const optionName = displayName(model.name);
                  return (
                    <button
                      key={modelValue}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isSelected}
                      onClick={() => {
                        onChange(modelValue);
                        setOpen(false);
                        triggerRef.current?.focus();
                      }}
                      className="flex min-h-[34px] w-full cursor-pointer items-center gap-2 rounded-[12px] px-2 py-1.5 text-left text-[13px] leading-5 text-[#0F1115] transition-colors dark:text-[#F9FAFB] hover:bg-[rgba(38,49,72,0.06)] dark:hover:bg-white/[0.08]"
                    >
                      <span className="min-w-0 flex-1 truncate">{optionName.label}</span>
                      {optionName.badge ? (
                        <span className="shrink-0 rounded-full bg-[rgba(65,118,230,0.10)] px-2 py-[1px] text-[11px] font-medium leading-[17px] text-[#4176E6] dark:bg-[rgba(122,170,255,0.14)] dark:text-[#7AAAFF]">
                          {optionName.badge}
                        </span>
                      ) : null}
                      {model.reasoning ? (
                        <span className="shrink-0 text-[11px] leading-[17px] text-[#ADB2B8] dark:text-[#81858C]">
                          {t('chat.effort.high')}
                        </span>
                      ) : null}
                      {isSelected ? <Check className="ml-1 size-3.5 shrink-0" /> : null}
                    </button>
                  );
                })}
              </div>
            ))}
            {groups.length === 0 ? (
              <p className="px-2 py-2 text-[13px] leading-5 text-[#81858C] dark:text-[#ADB2B8]">
                {t('chat.noModels')}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
