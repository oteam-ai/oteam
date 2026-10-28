import { cn } from '@/lib/utils';
import { OteamMark } from './oteam-mark';

interface OteamLockupProps {
  /** Use the splash fill animation on the four-color O. */
  animated?: boolean;
  className?: string;
}

/** Four-color O + the "team" wordmark from the supplied brand logo. */
export function OteamLockup({ animated = false, className }: OteamLockupProps) {
  return (
    <span className={cn('oteam-lockup', className)} role="img" aria-label="oteam">
      <OteamMark animated={animated} className="oteam-lockup__mark" />
      <span className="oteam-lockup__wordmark" aria-hidden="true" />
    </span>
  );
}
