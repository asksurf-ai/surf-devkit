'use client';

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  computeChartGeometry,
  computePeriodStats,
  findNearestPointIndex,
  sliceTimeframe,
} from '@/lib/market-math';
import {
  formatAxisTimestamp,
  formatAxisUsd,
  formatLocalTimestamp,
  formatSignedPercent,
  formatSignedUsd,
  formatUsd,
  formatUtcTimestamp,
} from '@/lib/format';
import {
  ASSET_METADATA,
  SUPPORTED_SYMBOLS,
  TIMEFRAMES,
  type AssetMarketSnapshot,
  type MarketSymbol,
  type TimeframeKey,
} from '@/lib/market-types';
import { PeriodStatsGrid } from './period-stats';

interface MarketChartProps {
  symbol: MarketSymbol;
  snapshot: AssetMarketSnapshot | null;
  timeframe: TimeframeKey;
  loading: boolean;
  onSelectSymbol: (symbol: MarketSymbol) => void;
  onSelectTimeframe: (timeframe: TimeframeKey) => void;
  onRetry: () => void;
}

const CHART_HEIGHT = 310;
const CHART_PADDING = { top: 20, right: 78, bottom: 34, left: 16 };

export function MarketChart({
  symbol,
  snapshot,
  timeframe,
  loading,
  onSelectSymbol,
  onSelectTimeframe,
  onRetry,
}: MarketChartProps) {
  const gradientId = useId();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageWidth, setStageWidth] = useState<number>(860);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  useEffect(() => {
    const node = stageRef.current;
    if (!node) {
      return;
    }

    const updateWidth = () => {
      const nextWidth = Math.max(320, Math.floor(node.getBoundingClientRect().width));
      setStageWidth(nextWidth);
    };

    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateWidth);
      observer.observe(node);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  // Reset hover selection whenever asset or timeframe changes.
  useEffect(() => {
    setActiveIndex(null);
  }, [symbol, timeframe, snapshot?.latestTime]);

  const sliced = useMemo(() => {
    if (!snapshot || snapshot.status !== 'ok') {
      return { points: [], hasEnoughSamples: false, granularityNote: null };
    }
    return sliceTimeframe(snapshot.points, timeframe);
  }, [snapshot, timeframe]);

  const stats = useMemo(() => computePeriodStats(sliced.points), [sliced.points]);

  const geometry = useMemo(() => {
    if (sliced.points.length === 0) {
      return null;
    }
    return computeChartGeometry(sliced.points, stageWidth, CHART_HEIGHT, CHART_PADDING);
  }, [sliced.points, stageWidth]);

  const meta = ASSET_METADATA[symbol];
  const activeCoord =
    geometry && activeIndex !== null ? (geometry.coords[activeIndex] ?? null) : null;
  const inspectedPoint = activeCoord?.point ?? null;

  const displayPrice = inspectedPoint?.price ?? snapshot?.latestPrice ?? null;
  const displayTime = inspectedPoint?.time ?? snapshot?.latestTime ?? null;

  const openPrice = stats.open;
  const displayDeltaAbs =
    inspectedPoint && openPrice !== null
      ? inspectedPoint.price - openPrice
      : stats.changeAbs;
  const displayDeltaPct =
    inspectedPoint && openPrice !== null && openPrice > 0
      ? ((inspectedPoint.price - openPrice) / openPrice) * 100
      : stats.changePct;

  const strokeColor =
    stats.changePct === null
      ? '#38bdf8'
      : stats.changePct > 0
        ? '#22c55e'
        : stats.changePct < 0
          ? '#f87171'
          : '#38bdf8';

  const deltaTone =
    displayDeltaPct === null
      ? 'neutral'
      : displayDeltaPct > 0
        ? 'up'
        : displayDeltaPct < 0
          ? 'down'
          : 'neutral';

  const updatePointerIndex = useCallback(
    (clientX: number, targetElement: SVGSVGElement) => {
      if (!geometry || geometry.coords.length === 0) {
        return;
      }
      const rect = targetElement.getBoundingClientRect();
      if (rect.width <= 0) {
        return;
      }
      const localX = ((clientX - rect.left) / rect.width) * stageWidth;
      const plotWidth = geometry.plotRight - geometry.plotLeft;
      const clampedX = Math.max(geometry.plotLeft, Math.min(geometry.plotRight, localX));
      const ratio = plotWidth > 0 ? (clampedX - geometry.plotLeft) / plotWidth : 0;
      const targetTime = geometry.minTime + ratio * (geometry.maxTime - geometry.minTime);
      const nearest = findNearestPointIndex(sliced.points, targetTime);
      setActiveIndex(nearest >= 0 ? nearest : null);
    },
    [geometry, sliced.points, stageWidth],
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      updatePointerIndex(event.clientX, event.currentTarget);
    },
    [updatePointerIndex],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<SVGSVGElement>) => {
      const count = sliced.points.length;
      if (count === 0) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setActiveIndex((prev) => (prev === null ? count - 1 : Math.max(0, prev - 1)));
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setActiveIndex((prev) => (prev === null ? 0 : Math.min(count - 1, prev + 1)));
      } else if (event.key === 'Home') {
        event.preventDefault();
        setActiveIndex(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        setActiveIndex(count - 1);
      } else if (event.key === 'Escape') {
        setActiveIndex(null);
      }
    },
    [sliced.points.length],
  );

  const tooltipStyle = useMemo(() => {
    if (!activeCoord) {
      return undefined;
    }
    const placeLeft = activeCoord.x > stageWidth * 0.62;
    if (placeLeft) {
      return { right: Math.max(12, stageWidth - activeCoord.x + 14) };
    }
    return { left: Math.max(12, activeCoord.x + 14) };
  }, [activeCoord, stageWidth]);

  return (
    <section className="chart-panel" aria-label={`${meta.name} price chart`}>
      <div className="chart-header">
        <div className="chart-readout">
          <div className="chart-pair-row">
            <span
              className="asset-dot"
              style={{ backgroundColor: meta.accent }}
              aria-hidden="true"
            />
            <strong>{meta.name}</strong>
            <span className="mono">{meta.pair}</span>
            {inspectedPoint ? (
              <span className="pill mono" style={{ fontSize: 10 }}>
                Inspecting sample
              </span>
            ) : null}
          </div>

          <div className="chart-hero-row">
            <span className="chart-hero-price mono">
              {loading && !snapshot ? 'Loading…' : formatUsd(displayPrice)}
            </span>
            <span className={`delta-badge mono ${deltaTone}`}>
              {displayDeltaPct !== null ? (
                <>
                  <span>{formatSignedPercent(displayDeltaPct)}</span>
                  <span style={{ opacity: 0.78 }}>({formatSignedUsd(displayDeltaAbs)})</span>
                  <span style={{ opacity: 0.65, fontSize: 10 }}>{timeframe}</span>
                </>
              ) : (
                <span>{timeframe} Δ —</span>
              )}
            </span>
          </div>

          <div className="chart-timestamp mono">
            {displayTime !== null
              ? `${formatUtcTimestamp(displayTime)} · Local ${formatLocalTimestamp(displayTime)}`
              : 'Waiting for verified market sample'}
          </div>
        </div>

        <div className="chart-controls">
          <div className="segmented" role="group" aria-label="Select asset">
            {SUPPORTED_SYMBOLS.map((sym) => (
              <button
                key={sym}
                type="button"
                className={`segmented-btn${symbol === sym ? ' active' : ''}`}
                onClick={() => onSelectSymbol(sym)}
                aria-pressed={symbol === sym}
              >
                {sym}
              </button>
            ))}
          </div>

          <div className="segmented" role="group" aria-label="Select timeframe">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                className={`segmented-btn${timeframe === tf ? ' active' : ''}`}
                onClick={() => onSelectTimeframe(tf)}
                aria-pressed={timeframe === tf}
              >
                {tf}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="chart-stage" ref={stageRef}>
        {loading && !snapshot ? (
          <div className="chart-empty">
            <div className="skeleton" style={{ width: '85%', height: 180 }} />
            <p className="chart-empty-desc mono">Fetching 30-day market series from /api/market…</p>
          </div>
        ) : !snapshot || snapshot.status === 'error' ? (
          <div className="chart-empty">
            <p className="chart-empty-title">
              {snapshot?.error?.title ?? `${symbol} chart unavailable`}
            </p>
            <p className="chart-empty-desc">
              {snapshot?.error?.message ??
                'Real market data could not be loaded. Placeholder curves are never rendered.'}
            </p>
            <button type="button" className="refresh-btn" onClick={onRetry}>
              Retry
            </button>
          </div>
        ) : !sliced.hasEnoughSamples && sliced.points.length === 0 ? (
          <div className="chart-empty">
            <p className="chart-empty-title">No samples in {timeframe} window</p>
            <p className="chart-empty-desc">{sliced.granularityNote}</p>
            {timeframe !== '30D' ? (
              <button
                type="button"
                className="refresh-btn"
                onClick={() => onSelectTimeframe('30D')}
              >
                Switch to 30D
              </button>
            ) : null}
          </div>
        ) : geometry ? (
          <>
            {activeCoord ? (
              <div className="chart-tooltip" style={tooltipStyle}>
                <span className="tooltip-price mono">
                  {formatUsd(activeCoord.point.price)}
                </span>
                <span className="tooltip-meta mono">
                  {formatUtcTimestamp(activeCoord.point.time)}
                </span>
                <span className="tooltip-meta mono" style={{ opacity: 0.78 }}>
                  Local: {formatLocalTimestamp(activeCoord.point.time)}
                </span>
                {displayDeltaPct !== null ? (
                  <span
                    className={`tooltip-delta mono ${
                      displayDeltaPct > 0 ? 'up' : displayDeltaPct < 0 ? 'down' : ''
                    }`}
                  >
                    vs {timeframe} open: {formatSignedPercent(displayDeltaPct)} (
                    {formatSignedUsd(displayDeltaAbs)})
                  </span>
                ) : null}
              </div>
            ) : null}

            <svg
              className="chart-svg"
              viewBox={`0 0 ${stageWidth} ${CHART_HEIGHT}`}
              role="img"
              tabIndex={0}
              aria-label={`${meta.pair} ${timeframe} price series with ${sliced.points.length} samples. Use left and right arrow keys to inspect individual samples.`}
              onPointerMove={handlePointerMove}
              onPointerDown={handlePointerMove}
              onPointerLeave={() => setActiveIndex(null)}
              onKeyDown={handleKeyDown}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={strokeColor} stopOpacity="0.24" />
                  <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {/* Horizontal gridlines + Y-axis labels */}
              {geometry.yTicks.map((tick, idx) => (
                <g key={`y-${idx}`}>
                  <line
                    x1={geometry.plotLeft}
                    y1={tick.y}
                    x2={geometry.plotRight}
                    y2={tick.y}
                    stroke="rgba(255,255,255,0.06)"
                    strokeDasharray="3 4"
                  />
                  <text
                    x={geometry.plotRight + 8}
                    y={tick.y + 4}
                    fill="#64748b"
                    fontSize="11"
                    fontFamily="var(--font-mono)"
                  >
                    {formatAxisUsd(tick.value)}
                  </text>
                </g>
              ))}

              {/* X-axis ticks */}
              {geometry.xTicks.map((tick, idx) => {
                const anchor =
                  idx === 0
                    ? 'start'
                    : idx === geometry.xTicks.length - 1
                      ? 'end'
                      : 'middle';
                return (
                  <text
                    key={`x-${idx}`}
                    x={tick.x}
                    y={CHART_HEIGHT - 10}
                    textAnchor={anchor}
                    fill="#64748b"
                    fontSize="11"
                    fontFamily="var(--font-mono)"
                  >
                    {formatAxisTimestamp(tick.time, timeframe)}
                  </text>
                );
              })}

              {/* Area and Line (only when >= 2 real points exist) */}
              {geometry.areaPath ? (
                <path d={geometry.areaPath} fill={`url(#${gradientId})`} />
              ) : null}

              {geometry.linePath ? (
                <path
                  d={geometry.linePath}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ) : null}

              {/* Single-point marker if only 1 sample exists in window */}
              {geometry.coords.length === 1 && geometry.coords[0] ? (
                <circle
                  cx={geometry.coords[0].x}
                  cy={geometry.coords[0].y}
                  r="5"
                  fill={strokeColor}
                  stroke="#0b0e14"
                  strokeWidth="2"
                />
              ) : null}

              {/* Interactive crosshair */}
              {activeCoord ? (
                <g>
                  <line
                    x1={activeCoord.x}
                    y1={geometry.plotTop}
                    x2={activeCoord.x}
                    y2={geometry.plotBottom}
                    stroke="rgba(241, 245, 249, 0.28)"
                    strokeDasharray="3 3"
                  />
                  <line
                    x1={geometry.plotLeft}
                    y1={activeCoord.y}
                    x2={geometry.plotRight}
                    y2={activeCoord.y}
                    stroke="rgba(241, 245, 249, 0.16)"
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={activeCoord.x}
                    cy={activeCoord.y}
                    r="8"
                    fill={strokeColor}
                    fillOpacity="0.22"
                  />
                  <circle
                    cx={activeCoord.x}
                    cy={activeCoord.y}
                    r="4"
                    fill={strokeColor}
                    stroke="#0b0e14"
                    strokeWidth="2"
                  />
                </g>
              ) : null}
            </svg>
          </>
        ) : null}
      </div>

      <div className="chart-caption-bar mono">
        <span>
          {sliced.granularityNote
            ? sliced.granularityNote
            : `Showing ${sliced.points.length} real samples in ${timeframe} · Hover, drag, or use ←/→ keys to inspect`}
        </span>
        {!sliced.hasEnoughSamples && timeframe !== '30D' && snapshot?.status === 'ok' ? (
          <button
            type="button"
            className="segmented-btn active"
            onClick={() => onSelectTimeframe('30D')}
          >
            View 30D history
          </button>
        ) : null}
      </div>

      <PeriodStatsGrid stats={stats} timeframe={timeframe} />
    </section>
  );
}
