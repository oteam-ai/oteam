/** Compact human duration: `320ms`, `1.2s`, `1m 05s`. */
export function formatDuration(milliseconds?: number): string {
  if (milliseconds === undefined || !Number.isFinite(milliseconds) || milliseconds < 0) {
    return '';
  }
  if (milliseconds < 1000) return `${Math.max(1, Math.round(milliseconds))}ms`;
  // Round at 100ms granularity before formatting so 1450ms reads "1.5s".
  const tenths = Math.round(milliseconds / 100);
  if (tenths < 600) return `${(tenths / 10).toFixed(1)}s`;
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.round((tenths % 600) / 10);
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}
