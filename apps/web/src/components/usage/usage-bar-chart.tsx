'use client';

import type { UsageGroupPoint, UsagePoint, UsageRangePreset } from '@oteam/shared';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

interface UsageBarChartProps {
  points: UsagePoint[];
  groups: UsageGroupPoint[];
  grouped: boolean;
  hourly: boolean;
  preset: UsageRangePreset;
}

const COLORS = [
  '#1687f8',
  '#4da3ff',
  '#7cbcff',
  '#0f73df',
  '#a8d2ff',
  '#3b93f5',
];

function compact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}m`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(value);
}

function monthDay(point: UsagePoint): string {
  return `${point.date.slice(5, 7)}/${point.date.slice(8, 10)}`;
}

function axisLabels(points: UsagePoint[], preset: UsageRangePreset, hourly: boolean): string[] {
  if (hourly) {
    return points.map((point, index) =>
      [0, 8, 16, 23].includes(index) ? `${point.date.slice(11, 13)}:00` : '');
  }
  if (preset === 'last7') return points.map(monthDay);
  if (preset === 'last30' || preset === 'thisMonth' || preset === 'lastMonth') {
    const labels = Array<string>(points.length).fill('');
    const tickCount = preset === 'last30' ? 4 : Math.ceil(points.length / 7);
    let previousTick: UsagePoint | undefined;
    for (let tick = 0; tick < tickCount; tick += 1) {
      const index = tick * 7;
      const point = points[index];
      const monthChanged = previousTick !== undefined &&
        previousTick.date.slice(0, 7) !== point.date.slice(0, 7);
      if (preset === 'last30') {
        labels[index] = previousTick === undefined || monthChanged
          ? monthDay(point)
          : point.date.slice(8, 10);
      } else {
        labels[index] = point.date.slice(8, 10);
      }
      previousTick = point;
    }
    return labels;
  }
  return points.map(monthDay);
}

export function UsageBarChart({ points, groups, grouped, hourly, preset }: UsageBarChartProps) {
  const { t } = useI18n();
  const chartTitle = hourly ? t('usage.hourlyChart') : t('usage.dailyChart');
  const series = grouped
    ? groups.slice(0, 6).map((group) => ({
        key: group.key,
        label: group.label,
        points: group.points,
      }))
    : [{ key: 'total', label: t('usage.total'), points }];
  const max = Math.max(1, ...series.flatMap((item) => item.points.map((point) => point.totalTokens)));
  const width = Math.max(560, points.length * (grouped ? 56 : 30));
  const height = 220;
  const chartHeight = 164;
  const slot = width / Math.max(1, points.length);
  const barWidth = grouped ? Math.min(7, slot / (series.length + 1)) : Math.min(24, slot * 0.58);
  const labels = axisLabels(points, preset, hourly);

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className={cn('h-[220px] w-full', hourly ? 'min-w-[720px]' : 'min-w-[560px]')}
          role="img"
          aria-label={chartTitle}
        >
          {[0, 0.5, 1].map((ratio) => {
            const y = 12 + chartHeight * (1 - ratio);
            return (
              <g key={ratio}>
                <line x1="42" x2={width} y1={y} y2={y} stroke="var(--border)" strokeWidth="0.5" />
                <text x="34" y={y + 4} textAnchor="end" fontSize="10" fill="var(--muted-foreground)">
                  {compact(Math.round(max * ratio))}
                </text>
              </g>
            );
          })}
          {points.map((point, pointIndex) => {
            const center = 42 + slot * pointIndex + (slot - 42 / points.length) / 2;
            const totalWidth = barWidth * series.length;
            const label = labels[pointIndex] ?? '';
            return (
              <g key={point.date}>
                {series.map((item, seriesIndex) => {
                  const value = item.points[pointIndex]?.totalTokens ?? 0;
                  const barHeight = value === 0 ? 0 : Math.max(2, value / max * chartHeight);
                  const x = center - totalWidth / 2 + seriesIndex * barWidth;
                  const y = 12 + chartHeight - barHeight;
                  return (
                    <rect
                      key={item.key}
                      x={x}
                      y={y}
                      width={Math.max(1, barWidth - 1)}
                      height={barHeight}
                      rx="2"
                      fill={COLORS[seriesIndex % COLORS.length]}
                    >
                      <title>{`${point.date} · ${item.label}: ${value.toLocaleString()} ${t('usage.tokens', { count: '' }).trim()}`}</title>
                    </rect>
                  );
                })}
                {label === '' ? null : (
                  <text
                    x={center}
                    y="198"
                    textAnchor="middle"
                    fontSize="10"
                    fill="var(--muted-foreground)"
                  >
                    {label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      {grouped ? (
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
          {series.map((item, index) => (
            <span key={item.key} className="flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ backgroundColor: COLORS[index % COLORS.length] }} />
              <span className="max-w-40 truncate">{item.label}</span>
            </span>
          ))}
        </div>
      ) : null}
      <div className={cn('text-xs text-muted-foreground')}>
        {grouped && groups.length > 6 ? t('usage.group.more', { count: groups.length - 6 }) : null}
      </div>
    </div>
  );
}
