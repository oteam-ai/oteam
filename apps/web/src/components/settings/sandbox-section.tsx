'use client';

import { useEffect, useRef, useState, type ComponentType } from 'react';
import { Box, Check, Copy, Laptop, Loader2, Terminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/i18n';
import type { MessageKey } from '@/i18n/messages';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

export type SandboxBackend = 'host' | 'bwrap' | 'docker';

const STORAGE_KEY = 'oteam_sandbox_backend';
const DEFAULT_BACKEND: SandboxBackend = 'bwrap';
const BACKENDS: readonly SandboxBackend[] = ['host', 'bwrap', 'docker'];

function storeBackend(value: SandboxBackend): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // storage unavailable — cache is best-effort
  }
}

type ToneKey = 'red' | 'amber' | 'emerald';

const TONE: Record<ToneKey, string> = {
  red: 'bg-red-500',
  amber: 'bg-amber-500',
  emerald: 'bg-emerald-500',
};

/** Official Docker whale mark, monochrome to match the other line icons. */
function DockerMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M13.983 11.078h2.119a.186.186 0 00.186-.185V9.006a.186.186 0 00-.186-.186h-2.119a.185.185 0 00-.185.185v1.888c0 .102.083.185.185.185m-2.954-5.43h2.118a.186.186 0 00.186-.186V3.574a.186.186 0 00-.186-.185h-2.118a.185.185 0 00-.185.185v1.888c0 .102.082.185.185.185m0 2.716h2.118a.187.187 0 00.186-.186V6.29a.186.186 0 00-.186-.185h-2.118a.185.185 0 00-.185.185v1.887c0 .102.082.185.185.186m-2.93 0h2.12a.186.186 0 00.184-.186V6.29a.185.185 0 00-.185-.185H8.1a.185.185 0 00-.185.185v1.887c0 .102.083.185.185.186m-2.964 0h2.119a.186.186 0 00.185-.186V6.29a.185.185 0 00-.185-.185H5.136a.186.186 0 00-.186.185v1.887c0 .102.084.185.186.186m5.893 2.715h2.118a.186.186 0 00.186-.185V9.006a.186.186 0 00-.186-.186h-2.118a.185.185 0 00-.185.185v1.888c0 .102.082.185.185.185m-2.93 0h2.12a.185.185 0 00.184-.185V9.006a.185.185 0 00-.184-.186h-2.12a.185.185 0 00-.184.185v1.888c0 .102.083.185.185.185m-2.964 0h2.119a.185.185 0 00.185-.185V9.006a.185.185 0 00-.184-.186h-2.12a.186.186 0 00-.186.186v1.887c0 .102.084.185.186.185m-2.92 0h2.12a.185.185 0 00.184-.185V9.006a.185.185 0 00-.184-.186h-2.12a.185.185 0 00-.184.185v1.888c0 .102.082.185.185.185M23.763 9.89c-.065-.051-.672-.51-1.954-.51-.338.001-.676.03-1.01.087-.248-1.7-1.653-2.53-1.716-2.566l-.344-.199-.226.327c-.284.438-.49.922-.612 1.43-.23.97-.09 1.882.403 2.661-.595.332-1.55.413-1.744.42H.751a.751.751 0 00-.75.748 11.376 11.376 0 00.692 4.062c.545 1.428 1.355 2.48 2.41 3.124 1.18.723 3.1 1.137 5.275 1.137.983.003 1.963-.086 2.93-.266a12.248 12.248 0 003.823-1.389c.98-.567 1.86-1.288 2.61-2.136 1.252-1.418 1.998-2.997 2.553-4.4h.221c1.372 0 2.215-.549 2.68-1.009.309-.293.55-.65.707-1.046l.098-.288Z" />
    </svg>
  );
}

interface InstallStep {
  labelKey: MessageKey;
  command?: string;
  noteKey?: MessageKey;
}

interface BackendDef {
  value: SandboxBackend;
  Icon: ComponentType<{ className?: string }>;
  labelKey: MessageKey;
  summaryKey: MessageKey;
  platformsKey: MessageKey;
  introKey: MessageKey;
  security: { levelKey: MessageKey; tone: ToneKey };
  performance: { levelKey: MessageKey; tone: ToneKey };
  installNoteKey?: MessageKey;
  installSteps?: InstallStep[];
}

const BACKEND_DEFS: BackendDef[] = [
  {
    value: 'host',
    Icon: Laptop,
    labelKey: 'settings.sandbox.host',
    summaryKey: 'settings.sandbox.host.summary',
    platformsKey: 'settings.sandbox.host.platforms',
    introKey: 'settings.sandbox.host.intro',
    security: { levelKey: 'settings.sandbox.level.low', tone: 'red' },
    performance: { levelKey: 'settings.sandbox.perf.native', tone: 'emerald' },
    installNoteKey: 'settings.sandbox.host.install',
  },
  {
    value: 'bwrap',
    Icon: Terminal,
    labelKey: 'settings.sandbox.bwrap',
    summaryKey: 'settings.sandbox.bwrap.summary',
    platformsKey: 'settings.sandbox.bwrap.platforms',
    introKey: 'settings.sandbox.bwrap.intro',
    security: { levelKey: 'settings.sandbox.level.medium', tone: 'amber' },
    performance: { levelKey: 'settings.sandbox.perf.strong', tone: 'emerald' },
    installSteps: [
      { labelKey: 'settings.sandbox.install.debian', command: 'sudo apt install bubblewrap' },
      { labelKey: 'settings.sandbox.install.fedora', command: 'sudo dnf install bubblewrap' },
      { labelKey: 'settings.sandbox.install.arch', command: 'sudo pacman -S bubblewrap' },
      { labelKey: 'settings.sandbox.install.verify', command: 'bwrap --version' },
    ],
  },
  {
    value: 'docker',
    Icon: DockerMark,
    labelKey: 'settings.sandbox.docker',
    summaryKey: 'settings.sandbox.docker.summary',
    platformsKey: 'settings.sandbox.docker.platforms',
    introKey: 'settings.sandbox.docker.intro',
    security: { levelKey: 'settings.sandbox.level.high', tone: 'emerald' },
    performance: { levelKey: 'settings.sandbox.perf.medium', tone: 'amber' },
    installSteps: [
      { labelKey: 'settings.sandbox.install.linux', command: 'curl -fsSL https://get.docker.com | sh' },
      { labelKey: 'settings.sandbox.install.desktop', noteKey: 'settings.sandbox.docker.desktopNote' },
      { labelKey: 'settings.sandbox.install.image', command: 'docker pull oteamai/oteamos' },
      { labelKey: 'settings.sandbox.install.verify', command: 'docker --version' },
    ],
  },
];

/** Card metric row: label on the left, level + colored dot on the right. */
function CardMeta({
  label,
  level,
  tone,
}: {
  label: string;
  level: string;
  tone: ToneKey;
}) {
  return (
    <span className="flex w-full items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="inline-flex items-center gap-1.5 text-foreground">
        {level}
        <span className={cn('size-1.5 shrink-0 rounded-full', TONE[tone])} aria-hidden="true" />
      </span>
    </span>
  );
}

function CommandRow({
  command,
  copied,
  onCopy,
}: {
  command: string;
  copied: boolean;
  onCopy: (command: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2">
      <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
        {command}
      </code>
      <button
        type="button"
        onClick={() => onCopy(command)}
        aria-label={copied ? t('settings.sandbox.copied') : t('settings.sandbox.copy')}
        title={copied ? t('settings.sandbox.copied') : t('settings.sandbox.copy')}
        className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
      >
        {copied ? (
          <Check className="size-3.5 text-emerald-500" />
        ) : (
          <Copy className="size-3.5" />
        )}
      </button>
    </div>
  );
}

function DetailBlock({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      {children}
    </div>
  );
}

function BackendDetail({
  def,
  copied,
  onCopy,
}: {
  def: BackendDef;
  copied: string | null;
  onCopy: (command: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-4 rounded-2xl border-[0.5px] bg-background px-5 py-5">
      <div className="flex items-center gap-2">
        <def.Icon className="size-4 shrink-0" />
        <span className="text-sm font-normal">{t(def.labelKey)}</span>
      </div>

      <DetailBlock label={t('settings.sandbox.platforms')}>
        <p className="text-sm">{t(def.platformsKey)}</p>
      </DetailBlock>

      <DetailBlock label={t('settings.sandbox.intro')}>
        <p className="text-sm leading-relaxed text-muted-foreground">{t(def.introKey)}</p>
      </DetailBlock>

      <DetailBlock label={t('settings.sandbox.install')}>
        {def.installNoteKey ? (
          <p className="text-sm text-muted-foreground">{t(def.installNoteKey)}</p>
        ) : (
          <div className="space-y-2.5">
            {def.installSteps?.map((step) => (
              <div key={step.labelKey} className="space-y-1">
                <div className="text-xs text-muted-foreground">{t(step.labelKey)}</div>
                {step.command ? (
                  <CommandRow
                    command={step.command}
                    copied={copied === step.command}
                    onCopy={onCopy}
                  />
                ) : step.noteKey ? (
                  <p className="text-sm text-muted-foreground">{t(step.noteKey)}</p>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </DetailBlock>
    </div>
  );
}

export function SandboxSection() {
  const { t } = useI18n();
  const [backend, setBackend] = useState<SandboxBackend>(DEFAULT_BACKEND);
  const [pending, setPending] = useState<SandboxBackend | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cached: string | null = null;
    try {
      cached = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      // storage unavailable
    }
    if (BACKENDS.includes(cached as SandboxBackend)) {
      setBackend(cached as SandboxBackend);
    }
    let cancelled = false;
    api
      .sandboxSettings()
      .then((res) => {
        if (cancelled) return;
        setBackend(res.backend);
        storeBackend(res.backend);
      })
      .catch(() => {
        // keep the cached selection when the server is unreachable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, []);

  const select = (value: SandboxBackend): void => {
    if (value === backend || pending) return;
    setPending(value);
    setError('');
    api
      .updateSandboxSettings(value)
      .then((res) => {
        setBackend(res.backend);
        storeBackend(res.backend);
      })
      .catch((err: unknown) => {
        setError(
          err instanceof Error && err.message
            ? err.message
            : t('settings.sandbox.switchFailed'),
        );
      })
      .finally(() => setPending(null));
  };

  const copy = (command: string): void => {
    const markCopied = (): void => {
      setCopied(command);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), 1500);
    };
    // execCommand fallback for contexts that deny the async Clipboard API.
    const fallback = (): void => {
      const area = document.createElement('textarea');
      area.value = command;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      document.body.removeChild(area);
      if (ok) markCopied();
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(command).then(markCopied).catch(fallback);
    } else {
      fallback();
    }
  };

  const active = BACKEND_DEFS.find((def) => def.value === backend) ?? BACKEND_DEFS[1];

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h3 className="text-base font-normal">{t('settings.sandbox')}</h3>
        <p className="text-sm text-muted-foreground">{t('settings.sandbox.hint')}</p>
      </div>

      <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-3">
        {BACKEND_DEFS.map((def) => {
          const selected = def.value === backend;
          const checking = pending === def.value;
          return (
            <button
              key={def.value}
              type="button"
              onClick={() => select(def.value)}
              disabled={pending !== null}
              aria-pressed={selected}
              aria-busy={checking}
              className={cn(
                'relative flex h-full flex-col items-start gap-2 rounded-2xl border-[0.5px] px-4 py-5 text-left transition-colors',
                selected
                  ? 'border-transparent bg-[var(--oteam-nav-hover)]'
                  : 'bg-background hover:bg-[var(--oteam-nav-hover)]',
                pending !== null && !checking && 'cursor-default opacity-60',
              )}
            >
              {checking ? (
                <Loader2
                  className="absolute right-3 top-3 size-4 animate-spin text-muted-foreground"
                  aria-hidden="true"
                />
              ) : selected ? (
                <Check
                  className="absolute right-3 top-3 size-4 text-muted-foreground"
                  aria-hidden="true"
                />
              ) : null}
              <def.Icon className="size-5 shrink-0" />
              <span className="text-sm font-normal">{t(def.labelKey)}</span>
              <span className="text-xs leading-relaxed text-muted-foreground">
                {t(def.summaryKey)}
              </span>
              <span className="mt-auto flex w-full flex-col gap-1.5 pt-3 text-xs">
                <CardMeta
                  label={t('settings.sandbox.security')}
                  level={t(def.security.levelKey)}
                  tone={def.security.tone}
                />
                <CardMeta
                  label={t('settings.sandbox.performance')}
                  level={t(def.performance.levelKey)}
                  tone={def.performance.tone}
                />
              </span>
            </button>
          );
        })}
      </div>

      {/* Fixed-height slot so the checking indicator never shifts the layout. */}
      <div className="flex h-5 items-center" aria-live="polite">
        {pending ? (
          <p
            className="flex items-center gap-1.5 text-sm text-muted-foreground"
            role="status"
          >
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            {t('settings.sandbox.checking')}
          </p>
        ) : null}
      </div>

      <BackendDetail def={active} copied={copied} onCopy={copy} />

      <Dialog open={error !== ''} onOpenChange={(open) => !open && setError('')}>
        <DialogContent className="max-w-sm rounded-2xl border-[0.5px] p-6">
          <DialogHeader>
            <DialogTitle className="text-base font-normal">
              {t('settings.sandbox.switchFailedTitle')}
            </DialogTitle>
            <DialogDescription className="break-words text-sm leading-relaxed">
              {error}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button size="sm" onClick={() => setError('')}>
              {t('settings.sandbox.errorDismiss')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Tab icon for the Sandbox settings tab. */
export function SandboxIcon({ className }: { className?: string }) {
  return <Box className={cn('size-4', className)} />;
}