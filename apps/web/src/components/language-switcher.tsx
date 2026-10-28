'use client';

import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useI18n();
  const next = locale === 'zh' ? 'en' : 'zh';

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() => setLocale(next)}
      title={t('language.label')}
    >
      {locale === 'zh' ? t('language.en') : t('language.zh')}
    </Button>
  );
}
