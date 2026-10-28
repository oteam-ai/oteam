import { cn } from '@/lib/utils';
import { OteamLockup } from './oteam-lockup';

interface BrandSplashProps {
  /** Announced to screen readers while the app boots. */
  label?: string;
  /** Fade the splash out while it is being unmounted. */
  exiting?: boolean;
}

export function BrandSplash({ label = '加载中…', exiting = false }: BrandSplashProps) {
  return (
    <div
      className={cn('oteam-splash', exiting && 'oteam-splash--leaving')}
      role="status"
      aria-live="polite"
      aria-busy={!exiting}
    >
      <OteamLockup animated className="oteam-splash__lockup" />
      <p className="oteam-splash__slogan">让AI在企业里真干活</p>
      <span className="sr-only">{label}</span>
    </div>
  );
}
