'use client';

import { useEffect, useState } from 'react';
import type { User } from '@oteam/shared';
import { ShieldCheck, Users as UsersIcon_ } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

/** Badge marking the user as a system administrator. */
function AdminBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-xs text-muted-foreground">
      <ShieldCheck className="size-3" />
      {label}
    </span>
  );
}

/** Users management tab; visible to administrators only. */
export function UsersSection({ me }: { me: User }) {
  const { t } = useI18n();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .users()
      .then((list) => {
        if (!cancelled) setUsers(list);
      })
      .catch(() => {
        if (!cancelled) setError(t('settings.users.loadFailed'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  async function toggleAdmin(user: User): Promise<void> {
    setError('');
    setPendingId(user.id);
    try {
      const updated = await api.updateUserAdmin(user.id, !user.isAdmin);
      setUsers((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.updateFailed'));
    } finally {
      setPendingId(null);
    }
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h3 className="text-base font-normal">{t('settings.users')}</h3>
        <p className="text-sm text-muted-foreground">
          {t('settings.users.hint')}
        </p>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      {loading ? (
        <p className="text-sm text-muted-foreground">{t('chat.loading')}</p>
      ) : (
        <div className="space-y-3">
          {users.map((user) => {
            const isSelf = user.id === me.id;
            return (
              <div
                key={user.id}
                className="flex items-center gap-3 rounded-2xl border bg-background px-5 py-4"
              >
                {user.avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element -- data URL avatar
                  <img
                    src={user.avatar}
                    alt=""
                    className="size-8 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium">
                    {(user.name || user.email).slice(0, 1).toUpperCase() ||
                      '?'}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 truncate text-sm">
                    <span className="truncate">{user.name || user.email}</span>
                    {isSelf ? (
                      <span
                        className={cn(
                          'shrink-0 rounded-md border px-2 py-0.5 text-xs text-muted-foreground',
                        )}
                      >
                        {t('settings.users.you')}
                      </span>
                    ) : null}
                    {user.isAdmin ? (
                      <AdminBadge label={t('settings.users.admin')} />
                    ) : null}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {user.email}
                  </p>
                </div>
                {isSelf ? null : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    disabled={pendingId === user.id}
                    onClick={() => void toggleAdmin(user)}
                  >
                    {user.isAdmin
                      ? t('settings.users.removeAdmin')
                      : t('settings.users.setAdmin')}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Tab icon for the Users settings tab. */
export function UsersIcon({ className }: { className?: string }) {
  return <UsersIcon_ className={cn('size-4', className)} />;
}
