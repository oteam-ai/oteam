import { cn } from '@/lib/utils';

/** Four-color O of the oteam mark, split into four butt-joined 90° arcs. */
const OTEAM_O_ARCS = [
  { color: 'var(--oteam-red)', d: 'M 8.42 100 A 91.58 91.58 0 0 1 100 8.42' },
  { color: 'var(--oteam-yellow)', d: 'M 100 8.42 A 91.58 91.58 0 0 1 191.58 100' },
  { color: 'var(--oteam-green)', d: 'M 191.58 100 A 91.58 91.58 0 0 1 100 191.58' },
  { color: 'var(--oteam-blue)', d: 'M 100 191.58 A 91.58 91.58 0 0 1 8.42 100' },
] as const;

interface OteamMarkProps {
  /** Fill the four arcs one by one, one full paint cycle per 2s. */
  animated?: boolean;
  className?: string;
}

export function OteamMark({ animated = false, className }: OteamMarkProps) {
  return (
    <svg
      viewBox="0 0 200 200"
      fill="none"
      aria-hidden="true"
      className={cn('oteam-o', animated && 'oteam-o--animated', className)}
    >
      <g className="oteam-o__track" strokeWidth={8.83} strokeOpacity={0.22}>
        {OTEAM_O_ARCS.map((arc) => (
          <path key={arc.color} d={arc.d} stroke={arc.color} />
        ))}
      </g>
      <g className="oteam-o__fill" strokeWidth={8.83}>
        {OTEAM_O_ARCS.map((arc, index) => (
          <path
            key={arc.color}
            className={animated ? `oteam-o__arc oteam-o__arc--${index + 1}` : undefined}
            d={arc.d}
            stroke={arc.color}
            pathLength={100}
          />
        ))}
      </g>
    </svg>
  );
}
