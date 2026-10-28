'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { User } from '@oteam/shared';
import { Check, LogOut } from 'lucide-react';
import { useTheme, type Theme } from '@/components/theme-provider';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { useI18n } from '@/i18n';
import type { Locale } from '@/i18n/messages';
import { cn } from '@/lib/utils';

type SettingsTab = 'profile' | 'general';

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: User | null;
  onUserUpdated: (user: User) => void;
  onLogout: () => void;
}

function OptionGroup<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="inline-flex rounded-md border border-input p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          className={cn(
            'rounded-sm px-3 py-1.5 text-sm transition-colors',
            value === option.value
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function ProfileSection({
  user,
  onUserUpdated,
}: {
  user: User | null;
  onUserUpdated: (user: User) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setName(user?.name ?? '');
    setEmail(user?.email ?? '');
    setPassword('');
    setConfirm('');
    setSaved(false);
    setError('');
  }, [user]);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (password && password !== confirm) {
      setError(t('register.passwordMismatch'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      const { user: updated } = await api.updateProfile({
        name,
        email,
        ...(password ? { password } : {}),
      });
      onUserUpdated(updated);
      setPassword('');
      setConfirm('');
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.updateFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      id="settings-profile-form"
      onSubmit={(event) => void onSubmit(event)}
      className="space-y-4"
    >
      <div className="space-y-2">
        <Label htmlFor="settings-name">{t('register.name')}</Label>
        <Input
          id="settings-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          minLength={2}
          maxLength={64}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="settings-email">{t('register.email')}</Label>
        <Input
          id="settings-email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="settings-password">{t('register.password')}</Label>
        <Input
          id="settings-password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder={t('settings.passwordHint')}
          minLength={8}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="settings-confirm">{t('register.confirm')}</Label>
        <Input
          id="settings-confirm"
          type="password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
        />
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {saved ? (
        <p className="flex items-center gap-1 text-sm text-green-600">
          <Check className="size-3.5" /> {t('settings.saved')}
        </p>
      ) : null}
      <Button type="submit" disabled={saving}>
        {saving ? t('settings.saving') : t('settings.save')}
      </Button>
    </form>
  );
}

function GeneralSection() {
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme } = useTheme();

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label>{t('settings.language')}</Label>
        <OptionGroup<Locale>
          value={locale}
          onChange={setLocale}
          options={[
            { value: 'zh', label: t('language.zh') },
            { value: 'en', label: t('language.en') },
          ]}
        />
      </div>
      <div className="space-y-2">
        <Label>{t('settings.appearance')}</Label>
        <OptionGroup<Theme>
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'system', label: t('settings.theme.system') },
            { value: 'light', label: t('settings.theme.light') },
            { value: 'dark', label: t('settings.theme.dark') },
          ]}
        />
      </div>
    </div>
  );
}

export function SettingsDialog({
  open,
  onOpenChange,
  user,
  onUserUpdated,
  onLogout,
}: SettingsDialogProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<SettingsTab>('profile');

  const tabs = [
    { key: 'profile' as const, label: t('settings.profile') },
    { key: 'general' as const, label: t('settings.general') },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl p-0">
        <DialogHeader className="border-b px-6 py-4">
          <DialogTitle>{t('settings.title')}</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-[320px]">
          <nav className="flex w-40 shrink-0 flex-col space-y-1 border-r p-2">
            {tabs.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={cn(
                  'w-full rounded-md px-3 py-2 text-left text-sm hover:bg-accent',
                  tab === item.key && 'bg-accent font-medium',
                )}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={onLogout}
              className="mt-auto flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-destructive hover:bg-destructive/10"
            >
              <LogOut className="size-4" /> {t('chat.logout')}
            </button>
          </nav>
          <div className="flex-1 overflow-y-auto p-6">
            {tab === 'profile' ? (
              <ProfileSection user={user} onUserUpdated={onUserUpdated} />
            ) : (
              <GeneralSection />
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
