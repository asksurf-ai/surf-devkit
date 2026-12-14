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
  SURF_REQUEST_HEADER,
  type ApiSuccess,
  type SafeApiError,
} from '@/lib/api-types';
import {
  PRICE_API_PATH,
  PRICE_REQUEST_TAG,
  type PriceApiResponse,
  type StarterPriceData,
} from '@/lib/starter-types';
import {
  computeSparkGeometry,
  createNetworkError,
  createUnexpectedHttpError,
  findNearestIndex,
  formatAuthBillingLabel,
  formatAxisUsd,
  formatLocalTime,
  formatSignedPercent,
  formatUsd,
  formatUtcDay,
  formatUtcTimestamp,
  isSafeApiError,
} from '@/lib/starter-ui';

const SPARK_HEIGHT = 180;

export function StarterPriceView() {
  const gradientId = useId();
  const [response, setResponse] = useState<ApiSuccess<StarterPriceData> | null>(null);
  const [error, setError] = useState<SafeApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [stageWidth, setStageWidth] = useState(640);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;

    const measure = () => {
      const w = Math.max(280, Math.floor(node.getBoundingClientRect().width - 28));
      setStageWidth(w);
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

  const loadPrice = useCallback(async (forceRefresh: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++reqIdRef.current;

    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const url = forceRefresh ? `${PRICE_API_PATH}?refresh=1` : PRICE_API_PATH;
      const res = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          [SURF_REQUEST_HEADER]: PRICE_REQUEST_TAG,
        },
        signal: controller.signal,
      });

      const body = (await res.json().catch(() => null)) as PriceApiResponse | null;
      if (controller.signal.aborted || reqId !== reqIdRef.current) return;

      if (body && body.ok === true && body.data) {
        setResponse(body);
        setError(null);
        setActiveIndex(null);
      } else if (body && body.ok === false && isSafeApiError(body.error)) {
        setError(body.error);
      } else {
        setError(createUnexpectedHttpError(res.status));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (reqId !== reqIdRef.current) return;
      setError(createNetworkError(PRICE_API_PATH));
    } finally {
      if (!controller.signal.aborted && reqId === reqIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPrice(false);
    return () => abortRef.current?.abort();
  }, [loadPrice]);

  const data = response?.data ?? null;
  const points = data?.points ?? [];

  const geometry = useMemo(
    () => (points.length > 0 ? computeSparkGeometry(points, stageWidth, SPARK_HEIGHT) : null),
    [points, stageWidth],
  );

  const summary = useMemo(() => {
    if (points.length === 0) {
      return { open: null as number | null, high: null as number | null, low: null as number | null };
    }
    const first = points[0];
    if (!first) return { open: null, high: null, low: null };
    let high = first.price;
    let low = first.price;
    for (let i = 1; i < points.length; i += 1) {
      const p = points[i];
      if (!p) continue;
      if (p.price > high) high = p.price;
      if (p.price < low) low = p.price;
    }
    return { open: first.price, high, low };
  }, [points]);

  const activeCoord =
    geometry && activeIndex !== null ? (geometry.coords[activeIndex] ?? null) : null;
  const displayPrice = activeCoord?.point.price ?? data?.latestPrice ?? null;
  const displayTime = activeCoord?.point.time ?? data?.latestTime ?? null;
  const fullChangePct = data?.changePct ?? null;
  const sampleDeltaPct = useMemo(() => {
    if (!activeCoord || activeIndex === 0) return null;
    if (summary.open === null || summary.open <= 0) return null;
    return ((activeCoord.point.price - summary.open) / summary.open) * 100;
  }, [activeCoord, activeIndex, summary.open]);

  const tone =
    fullChangePct === null
      ? ''
      : fullChangePct > 0
        ? 'up'
        : fullChangePct < 0
          ? 'down'
          : '';
  const sampleTone =
    sampleDeltaPct === null
      ? ''
      : sampleDeltaPct > 0
        ? 'up'
        : sampleDeltaPct < 0
          ? 'down'
          : '';
  const strokeColor =
    data?.changePct === null || data?.changePct === undefined
      ? '#0d7469'
      : data.changePct > 0
        ? '#15803d'
        : data.changePct < 0
          ? '#b91c1c'
          : '#0d7469';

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
      const nearest = findNearestIndex(points, targetTime);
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

  return (
    <main className="starter-shell">
      <header className="starter-header">
        <div className="starter-brand">
          <span className="starter-kicker mono">
            <span>Surf DevKit</span>
            <span className="pill pill-accent">Starter</span>
          </span>
          <h1 className="starter-title">BTC Spot Price Reference</h1>
          <p className="starter-subtitle">
            Minimal single-route example via server-only <code className="mono">@surf-ai/sdk</code>
          </p>
        </div>

        <div className="starter-actions">
          <span className="pill mono">127.0.0.1</span>
          <button
            type="button"
            className="refresh-btn"
            onClick={() => void loadPrice(true)}
            disabled={loading || refreshing}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              className={refreshing ? 'spin' : undefined}
              aria-hidden="true"
            >
              <path
                d="M21 12a9 9 0 1 1-2.64-6.36"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M21 3v6h-6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
          </button>
        </div>
      </header>

      {error ? (
        <section
          className={`error-banner${error.code === 'RATE_LIMITED' || error.code === 'NO_DATA' ? ' warning' : ''}`}
          role="alert"
          aria-live="polite"
        >
          <div className="error-banner-body">
            <div className="error-banner-head">
              <span className="error-code-badge mono">
                {error.code} · {error.status}
              </span>
              <span className="error-title">{error.title}</span>
              {!error.retryable ? (
                <span className="pill mono">Action required · Auto-retry off</span>
              ) : null}
            </div>
            <p className="error-message">{error.message}</p>
            <p className="error-hint">{error.hint}</p>
          </div>

          {error.retryable ? (
            <button
              type="button"
              className="refresh-btn"
              onClick={() => void loadPrice(true)}
              disabled={refreshing}
            >
              {refreshing ? 'Retrying…' : 'Retry'}
            </button>
          ) : null}
        </section>
      ) : null}

      <section className="price-sheet" aria-label="Bitcoin 30-day spot price">
        <div className="price-head">
          <div>
            <div className="asset-label-row">
              <span className="asset-monogram mono" aria-hidden="true">
                BTC
              </span>
              <span className="asset-title">Bitcoin</span>
              <span className="asset-pair mono">BTC / USD</span>
              {activeCoord ? <span className="pill mono">Sample</span> : null}
            </div>

            {loading && !data ? (
              <div className="skeleton" style={{ width: 230, height: 48 }} />
            ) : (
              <div className="hero-price mono">{formatUsd(displayPrice)}</div>
            )}

            <div className="hero-delta-row">
              <span className={`delta-chip mono${tone ? ` ${tone}` : ''}`}>
                {fullChangePct !== null ? `${formatSignedPercent(fullChangePct)} (30D)` : '30D Δ —'}
              </span>
              {activeCoord ? (
                activeIndex === 0 ? (
                  <span className="pill mono">At 30D open</span>
                ) : sampleDeltaPct !== null ? (
                  <span className={`delta-chip mono${sampleTone ? ` ${sampleTone}` : ''}`}>
                    {formatSignedPercent(sampleDeltaPct)} vs 30D open
                  </span>
                ) : null
              ) : null}
              <span className="quote-timestamp mono">
                {displayTime !== null
                  ? `${formatUtcTimestamp(displayTime)} · Local ${formatLocalTime(displayTime)}`
                  : 'No verified quote loaded'}
              </span>
            </div>
          </div>

          <span className="status-badge mono">
            <span
              className={`status-dot${data && !error ? ' live' : error ? ' error' : ''}`}
              aria-hidden="true"
            />
            <span>
              {loading && !data
                ? 'Loading'
                : data
                  ? response?.cached
                    ? 'Cached'
                    : 'Fetched'
                  : 'Unavailable'}
            </span>
          </span>
        </div>

        <div className="spark-stage" ref={stageRef}>
          {loading && !data ? (
            <div className="empty-state">
              <div className="skeleton" style={{ width: '100%', height: 140 }} />
              <p className="empty-desc mono">Fetching 30-day BTC history from {PRICE_API_PATH}…</p>
            </div>
          ) : !data || !geometry ? (
            <div className="empty-state">
              <p className="empty-title">
                {error?.title ?? 'No spot history available'}
              </p>
              <p className="empty-desc">
                {error?.hint ?? `Real quotes from ${PRICE_API_PATH} are required before rendering a series.`}
              </p>
              {!error || error.retryable ? (
                <button type="button" className="refresh-btn" onClick={() => void loadPrice(true)}>
                  Retry
                </button>
              ) : null}
            </div>
          ) : (
            <>
              <svg
                className="spark-svg"
                viewBox={`0 0 ${stageWidth} ${SPARK_HEIGHT}`}
                role="img"
                tabIndex={0}
                aria-label={`Bitcoin 30-day price chart with ${points.length} samples. Use left and right arrow keys to inspect samples.`}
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
                    <stop offset="0%" stopColor={strokeColor} stopOpacity="0.16" />
                    <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
                  </linearGradient>
                </defs>

                {geometry.yTicks.map((tick, idx) => (
                  <g key={`y-${idx}`}>
                    <line
                      x1={geometry.plotLeft}
                      y1={tick.y}
                      x2={geometry.plotRight}
                      y2={tick.y}
                      stroke="#e4e1d8"
                      strokeDasharray="3 4"
                    />
                    <text
                      x={geometry.plotRight + 8}
                      y={tick.y + 4}
                      fill="#767d8a"
                      fontSize="11"
                      fontFamily="var(--font-mono)"
                    >
                      {formatAxisUsd(tick.value)}
                    </text>
                  </g>
                ))}

                {geometry.xTicks.map((tick, idx) => (
                  <text
                    key={`x-${idx}`}
                    x={tick.x}
                    y={SPARK_HEIGHT - 6}
                    textAnchor={
                      idx === 0 ? 'start' : idx === geometry.xTicks.length - 1 ? 'end' : 'middle'
                    }
                    fill="#767d8a"
                    fontSize="11"
                    fontFamily="var(--font-mono)"
                  >
                    {formatUtcDay(tick.time)}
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
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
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
                      stroke="#4c5360"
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

              <div className="spark-caption mono">
                <span>
                  {points.length} real samples · {data.days}D window · Hover or use ←/→ keys
                </span>
                <span>Route: GET {PRICE_API_PATH}</span>
              </div>
            </>
          )}
        </div>

        <div className="metrics-strip" aria-label="30-day summary metrics">
          <div className="metric-item">
            <span className="metric-label">30D Open</span>
            <span className="metric-value mono">{formatUsd(summary.open)}</span>
          </div>
          <div className="metric-item">
            <span className="metric-label">30D High</span>
            <span className="metric-value mono">{formatUsd(summary.high)}</span>
          </div>
          <div className="metric-item">
            <span className="metric-label">30D Low</span>
            <span className="metric-value mono">{formatUsd(summary.low)}</span>
          </div>
          <div className="metric-item">
            <span className="metric-label">30D Change</span>
            <span
              className={`metric-value mono${
                data?.changePct !== null && data?.changePct !== undefined
                  ? data.changePct > 0
                    ? ' up'
                    : data.changePct < 0
                      ? ' down'
                      : ''
                  : ''
              }`}
            >
              {formatSignedPercent(data?.changePct ?? null)}
            </span>
          </div>
        </div>
      </section>

      <footer className="starter-footer mono">
        <div className="footer-meta">
          <span>Source: {response?.source ?? 'Surf Market Price API'}</span>
          <span>Billing: {formatAuthBillingLabel(response?.authModeHint)}</span>
        </div>
        <div className="footer-meta">
          <span>
            Cache:{' '}
            {response
              ? `${Math.round(response.cacheTtlMs / 1000)}s TTL (${response.cached ? 'hit' : 'fetched'})`
              : '—'}
          </span>
        </div>
      </footer>
    </main>
  );
}
