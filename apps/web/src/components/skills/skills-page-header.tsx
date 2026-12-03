import Link from 'next/link';
import type { ReactElement, ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { LanguageSwitcher } from '@/components/language-switcher';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface SkillsPageHeaderProps {
  /** Route the back button navigates to; omit to hide the back button. */
  backHref?: string;
  backLabel?: string;
  /** Embedded views return via state instead of routing; renders a button. */
  onBack?: () => void;
  /** Page title; omit on detail pages where the content shows its own heading. */
  title?: string;
  subtitle?: string;
  /** Extra controls rendered before the right slot. */
  actions?: ReactNode;
  /**
   * Right-side control. Defaults to the language switcher; the skills list
   * replaces it with the market-source picker.
   */
  right?: ReactNode;
}

/**
 * Sticky top bar shared by the standalone skills pages: back link, title and
 * the language switcher, mirroring the chat page header.
 */
export function SkillsPageHeader({
  backHref,
  backLabel,
  onBack,
  title,
  subtitle,
  actions,
  right,
}: SkillsPageHeaderProps): ReactElement {
  const backClass = cn(
    buttonVariants({ variant: 'ghost', size: 'sm' }),
    'shrink-0 pl-0 text-muted-foreground',
  );
  const backContent = (
    <>
      <ArrowLeft className="size-4" />
      <span className="hidden sm:inline">{backLabel}</span>
    </>
  );
  return (
    <header className="sticky top-0 z-20 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="mx-auto flex w-full max-w-6xl items-center gap-2 px-4 py-3 sm:gap-3 sm:px-6">
        {backLabel !== undefined && backHref !== undefined ? (
          <Link
            href={backHref}
            aria-label={backLabel}
            title={backLabel}
            className={backClass}
          >
            {backContent}
          </Link>
        ) : backLabel !== undefined && onBack !== undefined ? (
          <button
            type="button"
            onClick={onBack}
            aria-label={backLabel}
            title={backLabel}
            className={cn(backClass, 'cursor-pointer')}
          >
            {backContent}
          </button>
        ) : null}
        <div className="min-w-0 flex-1">
          {title !== undefined ? (
            <>
              <h1 className="truncate text-base font-semibold sm:text-lg">{title}</h1>
              {subtitle !== undefined ? (
                <p className="truncate text-xs text-muted-foreground sm:text-sm">
                  {subtitle}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          {right !== undefined ? right : <LanguageSwitcher />}
        </div>
      </div>
    </header>
  );
}
