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
import type { ApiSection } from '@/lib/api-types';
import type { NetWorth24h, PortfolioHoldings } from '@/lib/portfolio-types';
import {
  changeVsBaseline,
  computeNetWorthGeometry,
  findNearestNetWorthIndex,
  formatAxisUsd,
  formatSignedPercent,
  formatSignedUsd,
  formatUsd,
  formatUtcAxisTime,
  formatUtcTimestamp,
  heroReading,
  pickNetWorthHeadline,
  shortenAddress,
} from '@/lib/portfolio-ui';

interface PortfolioNetWorthCardProps {
  address: string;
  holdingsSection: ApiSection<PortfolioHoldings>;
  netWorthSection: ApiSection<NetWorth24h>;
  onRetry: () => void;
}

const CURVE_HEIGHT = 220;

export function PortfolioNetWorthCard({
  address,
  holdingsSection,
  netWorthSection,
  onRetry,
}: PortfolioNetWorthCardProps) {
  const gradientId = useId();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageWidth, setStageWidth] = useState(540);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const measure = () => {
      setStageWidth(Math.max(260, Math.floor(node.getBoundingClientRect().width - 20)));
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const obs = new ResizeObserver(measure);
      obs.observe(node);
      return () => obs.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  useEffect(() => {
    setActiveIndex(null);
  }, [address]);

  const holdings = holdingsSection.status === 'ok' ? holdingsSection.value : null;
  const netWorth = netWorthSection.status === 'ok' ? netWorthSection.value : null;
  const points = netWorth?.points ?? [];

  const geometry = useMemo(
    () => (points.length > 0 ? computeNetWorthGeometry(points, stageWidth, CURVE_HEIGHT) : null),
    [points, stageWidth],
  );

  const activeCoord =
    geometry && activeIndex !== null ? (geometry.coords[activeIndex] ?? null) : null;

  // Null totals stay "—": a failed balance must never read as $0.
  const headline = pickNetWorthHeadline(holdings, netWorth);
  const hero = heroReading(headline, activeCoord?.point ?? null);

  // changeUsd is null when the history has no sample about 24 h before the latest one.
  const fullChangeUsd = netWorth?.changeUsd ?? null;
  const fullChangePct = netWorth?.changePct ?? null;
  const baselineTime = netWorth?.baselineTime ?? null;
  const insufficientHistory = netWorth !== null && points.length > 0 && fullChangeUsd === null;
  const zeroBaseline = fullChangeUsd !== null && netWorth?.startUsd === 0;

  const activeIsBaseline = activeCoord !== null && activeCoord.point.time === baselineTime;
  const sampleChange = netWorth && activeCoord ? changeVsBaseline(netWorth, activeCoord.point) : null;
  const sampleChangeUsd = sampleChange?.usd ?? null;
  const sampleChangePct = sampleChange?.pct ?? null;

  const baselineCoord =
    geometry && baselineTime !== null
      ? (geometry.coords.find((coord) => coord.point.time === baselineTime) ?? null)
      : null;
  const firstTime = points[0]?.time ?? null;
  const latestTime = netWorth?.latestTime ?? null;

  const tone =
    fullChangeUsd === null
      ? ''
      : fullChangeUsd > 0
        ? 'up'
        : fullChangeUsd < 0
          ? 'down'
          : '';
  const sampleTone =
    sampleChangeUsd === null
      ? ''
      : sampleChangeUsd > 0
        ? 'up'
        : sampleChangeUsd < 0
          ? 'down'
          : '';

  const strokeColor =
    netWorth?.changeUsd === null || netWorth?.changeUsd === undefined
      ? '#1d4ed8'
      : netWorth.changeUsd > 0
        ? '#047857'
        : netWorth.changeUsd < 0
          ? '#be123c'
          : '#1d4ed8';

  const handlePointer = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      if (!geometry || points.length === 0) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      const localX = ((event.clientX - rect.left) / rect.width) * stageWidth;
      const plotW = geometry.plotRight - geometry.plotLeft;
      const clampedX = Math.max(geometry.plotLeft, Math.min(geometry.plotRight, localX));
      const ratio = plotW > 0 ? (clampedX - geometry.plotLeft) / plotW : 0;
      const targetTime = geometry.minTime + ratio * (geometry.maxTime - geometry.minTime);
      const nearest = findNearestNetWorthIndex(points, targetTime);
      setActiveIndex(nearest >= 0 ? nearest : null);
    },
    [geometry, points, stageWidth],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<SVGSVGElement>) => {
      const count = points.length;
      if (count === 0) return;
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
    [points.length],
  );

  const labels = holdings?.labels ?? null;

  return (
    <section className="ledger-card" aria-label="Wallet net worth overview">
      <div className="card-head">
        <div>
          <span className="card-kicker mono">
            Total Net Worth · {shortenAddress(address)}
            {hero.asOf !== null ? ` · as of ${formatUtcTimestamp(hero.asOf)}` : ''}
          </span>
          <div className="networth-hero mono">{formatUsd(hero.usd)}</div>
          {headline.detailUsd !== null ? (
            <p className="pnl-note" style={{ margin: '2px 0 0' }}>
              Holdings total {formatUsd(headline.detailUsd)}: a separate wallet-detail snapshot with no
              timestamp, so it can differ from the history.
            </p>
          ) : null}
          <div className="delta-row">
            <span className={`delta-badge mono${tone ? ` ${tone}` : ''}`}>
              {fullChangeUsd !== null ? (
                <>
                  <span>{formatSignedUsd(fullChangeUsd)}</span>
                  {fullChangePct !== null ? (
                    <span>({formatSignedPercent(fullChangePct)})</span>
                  ) : zeroBaseline ? (
                    <span>(% n/a: baseline $0)</span>
                  ) : null}
                  <span style={{ opacity: 0.72 }}>24h Net Worth Δ</span>
                </>
              ) : insufficientHistory ? (
                <span>24h Net Worth Δ · insufficient history</span>
              ) : (
                <span>24h Net Worth Δ —</span>
              )}
            </span>
            {activeCoord ? (
              activeIsBaseline ? (
                <span className="pill mono">
                  24h baseline · {formatUtcTimestamp(activeCoord.point.time)}
                </span>
              ) : (
                <>
                  {sampleChangeUsd !== null ? (
                    <span className={`delta-badge mono${sampleTone ? ` ${sampleTone}` : ''}`}>
                      <span>{formatSignedUsd(sampleChangeUsd)}</span>
                      {sampleChangePct !== null ? (
                        <span>({formatSignedPercent(sampleChangePct)})</span>
                      ) : null}
                      <span style={{ opacity: 0.72 }}>vs 24h baseline</span>
                    </span>
                  ) : null}
                  <span className="pill mono">{formatUtcTimestamp(activeCoord.point.time)}</span>
                </>
              )
            ) : null}
          </div>
          <p className="pnl-note" style={{ margin: '6px 0 0' }}>
            {insufficientHistory
              ? 'No sample from about 24 hours before the latest one, so there is no 24h change to show. '
              : fullChangeUsd !== null
                ? `Change since ${formatUtcTimestamp(baselineTime)} (includes transfers). `
                : 'Net-worth change includes transfers. '}
            Realized/unrealized cost-basis PnL is not available in the SDK.
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end' }}>
          {labels?.entityName ? (
            <span className="pill pill-navy">{labels.entityName}</span>
          ) : null}
          {labels?.entityType ? <span className="pill">{labels.entityType}</span> : null}
          {labels?.labels.slice(0, 3).map((tag) => (
            <span key={tag} className="pill">
              {tag}
            </span>
          ))}
        </div>
      </div>

      <div className="curve-stage" ref={stageRef}>
        {netWorthSection.status === 'error' ? (
          <div className="error-banner warning" role="alert" aria-live="polite">
            <div className="error-banner-body">
              <div className="error-banner-head">
                <span className="error-code-badge mono">
                  {netWorthSection.error.code} · {netWorthSection.error.status}
                </span>
                <span className="error-title">{netWorthSection.error.title}</span>
                {!netWorthSection.error.retryable ? (
                  <span className="pill mono">Action required</span>
                ) : null}
              </div>
              <p className="error-message">{netWorthSection.error.message}</p>
              <p className="error-hint">{netWorthSection.error.hint}</p>
            </div>
            {netWorthSection.error.retryable ? (
              <button type="button" className="refresh-btn" onClick={onRetry}>
                Retry
              </button>
            ) : null}
          </div>
        ) : !geometry ? (
          <div className="empty-ledger" style={{ border: 0, padding: '24px 12px' }}>
            <p className="empty-ledger-title" style={{ fontSize: 14 }}>
              No net-worth history returned
            </p>
            <p className="empty-ledger-desc" style={{ fontSize: 12.5 }}>
              The wallet returned zero net-worth samples. Synthetic curves are never drawn.
            </p>
          </div>
        ) : (
          <>
            <svg
              className="curve-svg"
              viewBox={`0 0 ${stageWidth} ${CURVE_HEIGHT}`}
              role="img"
              tabIndex={0}
              aria-label={`Wallet net-worth curve with ${points.length} samples from ${formatUtcTimestamp(firstTime)} to ${formatUtcTimestamp(latestTime)}. Use left and right arrow keys to inspect timestamps.`}
              onPointerMove={handlePointer}
              onPointerDown={handlePointer}
              onPointerLeave={(event) => {
                // Lifting a finger also fires pointerleave; keep a tapped point selected on touch.
                if (event.pointerType === 'mouse') setActiveIndex(null);
              }}
              onKeyDown={handleKeyDown}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={strokeColor} stopOpacity="0.18" />
                  <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {geometry.yTicks.map((tick, idx) => (
                <g key={`ny-${idx}`}>
                  <line
                    x1={geometry.plotLeft}
                    y1={tick.y}
                    x2={geometry.plotRight}
                    y2={tick.y}
                    stroke="#dce3ec"
                    strokeDasharray="3 4"
                  />
                  <text
                    x={geometry.plotRight + 8}
                    y={tick.y + 4}
                    fill="#64748b"
                    fontSize="10.5"
                    fontFamily="var(--font-mono)"
                  >
                    {formatAxisUsd(tick.value)}
                  </text>
                </g>
              ))}

              {geometry.xTicks.map((tick, idx) => (
                <text
                  key={`nx-${idx}`}
                  x={tick.x}
                  y={CURVE_HEIGHT - 6}
                  textAnchor={
                    idx === 0 ? 'start' : idx === geometry.xTicks.length - 1 ? 'end' : 'middle'
                  }
                  fill="#64748b"
                  fontSize="10.5"
                  fontFamily="var(--font-mono)"
                >
                  {formatUtcAxisTime(tick.time)}
                </text>
              ))}

              {geometry.areaPath ? (
                <path d={geometry.areaPath} fill={`url(#${gradientId})`} />
              ) : null}

              {geometry.linePath ? (
                <path
                  d={geometry.linePath}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}

              {baselineCoord ? (
                <g aria-hidden="true">
                  <line
                    x1={baselineCoord.x}
                    y1={geometry.plotTop}
                    x2={baselineCoord.x}
                    y2={geometry.plotBottom}
                    stroke="#94a3b8"
                    strokeDasharray="2 4"
                  />
                  <text
                    x={baselineCoord.x + 4}
                    y={geometry.plotTop + 10}
                    fill="#64748b"
                    fontSize="10"
                    fontFamily="var(--font-mono)"
                  >
                    24h baseline
                  </text>
                </g>
              ) : null}

              {geometry.coords.length === 1 && geometry.coords[0] ? (
                <circle
                  cx={geometry.coords[0].x}
                  cy={geometry.coords[0].y}
                  r="4.5"
                  fill={strokeColor}
                />
              ) : null}

              {activeCoord ? (
                <g>
                  <line
                    x1={activeCoord.x}
                    y1={geometry.plotTop}
                    x2={activeCoord.x}
                    y2={geometry.plotBottom}
                    stroke="#475569"
                    strokeOpacity="0.4"
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={activeCoord.x}
                    cy={activeCoord.y}
                    r="4.5"
                    fill={strokeColor}
                    stroke="#ffffff"
                    strokeWidth="2"
                  />
                </g>
              ) : null}
            </svg>

            <div
              className="mono"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 8,
                fontSize: 11,
                color: 'var(--text-muted)',
                marginTop: 6,
                flexWrap: 'wrap',
              }}
            >
              <span>
                {points.length} samples · {formatUtcTimestamp(firstTime)} →{' '}
                {formatUtcTimestamp(latestTime)} · Hover or use ←/→ keys
              </span>
              <span>
                {fullChangeUsd !== null
                  ? `24h baseline ${formatUsd(netWorth?.startUsd ?? null)} → Latest ${formatUsd(netWorth?.endUsd ?? null)}`
                  : `Latest ${formatUsd(netWorth?.endUsd ?? null)} · no 24h baseline`}
              </span>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
