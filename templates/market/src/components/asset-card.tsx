'use client';

import {
  ASSET_METADATA,
  type AssetMarketSnapshot,
  type MarketSymbol,
} from '@/lib/market-types';
import {
  formatSignedPercent,
  formatSignedUsd,
  formatUsd,
  formatUtcTimestamp,
} from '@/lib/format';

interface AssetCardProps {
  symbol: MarketSymbol;
  snapshot: AssetMarketSnapshot | null;
  loading: boolean;
  selected: boolean;
  onSelect: (symbol: MarketSymbol) => void;
}

export function AssetCard({
  symbol,
  snapshot,
  loading,
  selected,
  onSelect,
}: AssetCardProps) {
  const meta = ASSET_METADATA[symbol];
  const deltaPct = snapshot?.change24hPct ?? null;
  const deltaAbs = snapshot?.change24hAbs ?? null;
  const deltaTone =
    deltaPct === null ? 'neutral' : deltaPct > 0 ? 'up' : deltaPct < 0 ? 'down' : 'neutral';

  const hasRange =
    snapshot?.status === 'ok' &&
    snapshot.high30d !== null &&
    snapshot.low30d !== null &&
    snapshot.latestPrice !== null &&
    snapshot.high30d > snapshot.low30d;

  const rangePositionPct = hasRange
    ? Math.max(
        0,
        Math.min(
          100,
          ((snapshot.latestPrice! - snapshot.low30d!) /
            (snapshot.high30d! - snapshot.low30d!)) *
            100,
        ),
      )
    : null;

  return (
    <button
      type="button"
      className={`asset-card${selected ? ' selected' : ''}`}
      onClick={() => onSelect(symbol)}
      aria-pressed={selected}
    >
      <div className="asset-card-head">
        <div className="asset-identity">
          <span
            className="asset-dot"
            style={{ backgroundColor: meta.accent }}
            aria-hidden="true"
          />
          <div>
            <span className="asset-name">{meta.name}</span>
            <span className="asset-pair mono">{meta.pair}</span>
          </div>
        </div>
        {selected ? <span className="active-tag">Charting</span> : null}
      </div>

      {loading && !snapshot ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="skeleton" style={{ height: 34, width: '56%' }} />
          <div className="skeleton" style={{ height: 14, width: '78%' }} />
        </div>
      ) : snapshot?.status === 'ok' ? (
        <>
          <div className="asset-price-row">
            <span className="asset-price mono">{formatUsd(snapshot.latestPrice)}</span>
            <span className={`delta-badge mono ${deltaTone}`}>
              {deltaPct !== null ? (
                <>
                  <span>{formatSignedPercent(deltaPct)}</span>
                  <span style={{ opacity: 0.78 }}>({formatSignedUsd(deltaAbs)})</span>
                  <span style={{ opacity: 0.65, fontSize: 10 }}>24H</span>
                </>
              ) : (
                <span>24H Δ —</span>
              )}
            </span>
          </div>

          {hasRange && rangePositionPct !== null ? (
            <div className="range-block">
              <div className="range-labels mono">
                <span>30D Low {formatUsd(snapshot.low30d)}</span>
                <span>30D High {formatUsd(snapshot.high30d)}</span>
              </div>
              <div className="range-track" aria-hidden="true">
                <div className="range-fill" style={{ width: `${rangePositionPct}%` }} />
              </div>
            </div>
          ) : null}

          <div className="asset-foot mono">
            <span>Latest: {formatUtcTimestamp(snapshot.latestTime)}</span>
            <span>{snapshot.points.length} samples</span>
          </div>
        </>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="asset-price mono" style={{ color: 'var(--text-muted)' }}>
            —
          </div>
          <div className="asset-error-note">
            {snapshot?.error?.message ?? 'Market series currently unavailable.'}
          </div>
        </div>
      )}
    </button>
  );
}
