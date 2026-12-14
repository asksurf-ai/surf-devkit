'use client';

import { useMemo } from 'react';
import { Delta } from '@/components/ui/delta';
import { RangeBar } from '@/components/ui/range-bar';
import { Skeleton, StatePanel } from '@/components/ui/state-panel';
import { marketConclusion } from '@/lib/market-summary';
import { ASSET_METADATA, type AssetMarketSnapshot, type MarketSymbol } from '@/lib/market-types';
import { formatNumber, formatSignedNumber } from '@/lib/ui/format';

interface AssetCardProps {
  symbol: MarketSymbol;
  snapshot: AssetMarketSnapshot | null;
  loading: boolean;
  refreshing: boolean;
  selected: boolean;
  onSelect: (symbol: MarketSymbol) => void;
  onRetry: () => void;
}

const formatRange = (v: number) => formatNumber(v);

export function AssetCard({
  symbol,
  snapshot,
  loading,
  refreshing,
  selected,
  onSelect,
  onRetry,
}: AssetCardProps) {
  const meta = ASSET_METADATA[symbol];
  const sentence = useMemo(() => marketConclusion(snapshot), [snapshot]);

  const header = (
    <div className="market-quote-top">
      <span className="market-quote-name">{meta.name}</span>
      <span className="ui-label">{symbol}/USD</span>
      <span className="ui-spacer" />
      <span className="ui-label">24h</span>
    </div>
  );

  // Partial failure: render a non-button container so the Retry button is never nested inside a button.
  if (!loading && snapshot?.status === 'error') {
    return (
      <div className="market-quote-error" data-selected={selected}>
        {header}
        <StatePanel
          kind="partial"
          message={snapshot.error?.message ?? `${meta.name} series unavailable.`}
          onRetry={snapshot.error?.retryable !== false ? onRetry : undefined}
          retrying={refreshing}
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      className="market-quote"
      data-selected={selected}
      aria-pressed={selected}
      onClick={() => onSelect(symbol)}
    >
      {header}

      {loading && !snapshot ? (
        <div className="market-quote-skeleton" role="status" aria-label={`Loading ${meta.name} price`}>
          <Skeleton width="52%" height={34} />
          <Skeleton width="38%" height={12} />
          <Skeleton width="100%" height={8} style={{ marginTop: 8 }} />
        </div>
      ) : snapshot?.status === 'ok' ? (
        <>
          <div className="ui-hero-value market-quote-price">{formatNumber(snapshot.latestPrice)}</div>
          <div className="market-quote-change">
            {snapshot.change24hPct !== null ? (
              <>
                <Delta value={snapshot.change24hAbs} format={(v) => formatSignedNumber(v)} />
                <Delta value={snapshot.change24hPct} />
              </>
            ) : (
              <span className="ui-label">24h change appears once a full day of samples exists.</span>
            )}
          </div>
          {sentence ? <p className="market-quote-conclusion">{sentence}</p> : null}
          {snapshot.latestPrice !== null && snapshot.low30d !== null && snapshot.high30d !== null ? (
            <RangeBar
              value={snapshot.latestPrice}
              low={snapshot.low30d}
              high={snapshot.high30d}
              format={formatRange}
            />
          ) : null}
        </>
      ) : (
        <div className="ui-hero-value market-quote-price">—</div>
      )}
    </button>
  );
}
