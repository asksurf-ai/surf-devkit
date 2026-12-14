'use client';

import type { PeriodStats } from '@/lib/market-math';
import {
  formatSignedPercent,
  formatSignedUsd,
  formatUsd,
  formatUtcTimestamp,
} from '@/lib/format';
import type { TimeframeKey } from '@/lib/market-types';

interface PeriodStatsGridProps {
  stats: PeriodStats;
  timeframe: TimeframeKey;
}

export function PeriodStatsGrid({ stats, timeframe }: PeriodStatsGridProps) {
  const deltaTone =
    stats.changePct === null
      ? ''
      : stats.changePct > 0
        ? ' up'
        : stats.changePct < 0
          ? ' down'
          : '';

  return (
    <div className="stats-grid" aria-label={`${timeframe} period statistics`}>
      <div className="stat-cell">
        <span className="stat-label">{timeframe} Open</span>
        <span className="stat-value mono">{formatUsd(stats.open)}</span>
        <span className="stat-sub mono">{formatUtcTimestamp(stats.openTime)}</span>
      </div>

      <div className="stat-cell">
        <span className="stat-label">{timeframe} High</span>
        <span className="stat-value mono">{formatUsd(stats.high)}</span>
        <span className="stat-sub mono">{formatUtcTimestamp(stats.highTime)}</span>
      </div>

      <div className="stat-cell">
        <span className="stat-label">{timeframe} Low</span>
        <span className="stat-value mono">{formatUsd(stats.low)}</span>
        <span className="stat-sub mono">{formatUtcTimestamp(stats.lowTime)}</span>
      </div>

      <div className="stat-cell">
        <span className="stat-label">{timeframe} Change</span>
        <span className={`stat-value mono${deltaTone}`}>
          {formatSignedPercent(stats.changePct)}
        </span>
        <span className="stat-sub mono">
          {stats.changeAbs !== null
            ? `${formatSignedUsd(stats.changeAbs)} · ${stats.sampleCount} pts`
            : 'Insufficient samples'}
        </span>
      </div>
    </div>
  );
}
