'use client';

import {
  useCallback,
  useEffect,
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
  KLINES_API_PATH,
  KLINES_REQUEST_TAG,
  KLINE_INTERVALS,
  type KlineInterval,
  type KlinesApiResponse,
  type KlinesData,
} from '@/lib/klines-types';
import {
  ASSET_METADATA,
  SUPPORTED_SYMBOLS,
  type MarketSymbol,
} from '@/lib/market-types';
import {
  formatLocalTimestamp,
  formatSignedPercent,
  formatUtcTimestamp,
} from '@/lib/format';
import {
  computeCandlestickGeometry,
  createKlineHttpError,
  createKlineNetworkError,
  findCandleIndexAtX,
  formatBaseVolume,
  formatKlineAxisTime,
  formatQuoteAxis,
  formatQuotePrice,
  isSafeApiError,
  klineAxisLabelWidth,
  mapClientPointToViewBoxX,
  plannedKlineQuery,
} from '@/lib/kline-ui';

interface KlineChartProps {
  symbol: MarketSymbol;
  refreshSignal: number;
  onSelectSymbol: (symbol: MarketSymbol) => void;
}

const DEFAULT_CHART_WIDTH = 860;
const DEFAULT_CHART_HEIGHT = 340;

export function KlineChart({
  symbol,
  refreshSignal,
  onSelectSymbol,
}: KlineChartProps) {
  // Candles cost credits, so nothing loads until the user opens the panel.
  const [opened, setOpened] = useState(false);
  const [interval, setInterval] = useState<KlineInterval>('4h');
  const [response, setResponse] = useState<ApiSuccess<KlinesData> | null>(null);
  const [error, setError] = useState<SafeApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [stageSize, setStageSize] = useState({
    width: DEFAULT_CHART_WIDTH,
    height: DEFAULT_CHART_HEIGHT,
  });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef(0);
  const lastRefreshSignalRef = useRef(refreshSignal);

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;

    const updateSize = () => {
      const rect = node.getBoundingClientRect();
      const nextWidth = Math.max(280, Math.floor(rect.width));
      const nextHeight =
        rect.height > 0 ? Math.max(220, Math.floor(rect.height)) : DEFAULT_CHART_HEIGHT;
      setStageSize((prev) =>
        prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { width: nextWidth, height: nextHeight },
      );
    };
    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateSize);
      observer.observe(node);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  const loadKlines = useCallback(
    async (query: string, forceRefresh: boolean) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqId = ++reqIdRef.current;

      if (forceRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const res = await fetch(`${KLINES_API_PATH}?${query}`, {
          method: 'GET',
          cache: 'no-store',
          headers: {
            Accept: 'application/json',
            [SURF_REQUEST_HEADER]: KLINES_REQUEST_TAG,
          },
          signal: controller.signal,
        });

        const payload = (await res.json().catch(() => null)) as KlinesApiResponse | null;
        if (controller.signal.aborted || reqId !== reqIdRef.current) return;

        if (payload && payload.ok === true && payload.data) {
          setResponse(payload);
          setError(null);
          setActiveIndex(null);
        } else if (payload && payload.ok === false && isSafeApiError(payload.error)) {
          setError(payload.error);
        } else {
          setError(createKlineHttpError(res.status));
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (reqId !== reqIdRef.current) return;
        setError(createKlineNetworkError());
      } finally {
        if (!controller.signal.aborted && reqId === reqIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const isManualRefresh = refreshSignal !== lastRefreshSignalRef.current;
    lastRefreshSignalRef.current = refreshSignal;
    const query = plannedKlineQuery({ opened, symbol, interval, manualRefresh: isManualRefresh });
    if (query === null) return;
    if (!isManualRefresh) {
      setActiveIndex(null);
    }
    void loadKlines(query, isManualRefresh);
    return () => {
      abortRef.current?.abort();
    };
  }, [opened, symbol, interval, refreshSignal, loadKlines]);

  const retryKlines = () => {
    const query = plannedKlineQuery({ opened, symbol, interval, manualRefresh: true });
    if (query !== null) void loadKlines(query, true);
  };

  const activeResponse =
    response && response.data.symbol === symbol && response.data.interval === interval
      ? response
      : null;
  const activeData = activeResponse?.data ?? null;
  const candles = activeData ? activeData.candles : [];

  const geometry = useMemo(
    () =>
      candles.length > 0
        ? computeCandlestickGeometry(
            candles,
            stageSize.width,
            stageSize.height,
            klineAxisLabelWidth(interval),
          )
        : null,
    [candles, stageSize.width, stageSize.height, interval],
  );

  const activeItem =
    geometry && activeIndex !== null ? (geometry.items[activeIndex] ?? null) : null;
  const fallbackItem =
    geometry && geometry.items.length > 0
      ? (geometry.items[geometry.items.length - 1] ?? null)
      : null;
  const inspectedItem = activeItem ?? fallbackItem;
  const inspectedCandle = inspectedItem?.candle ?? null;

  const candleChangePct = useMemo(() => {
    if (!inspectedCandle || inspectedCandle.open <= 0) return null;
    return ((inspectedCandle.close - inspectedCandle.open) / inspectedCandle.open) * 100;
  }, [inspectedCandle]);

  const candleTone =
    candleChangePct === null ? '' : candleChangePct > 0 ? 'up' : candleChangePct < 0 ? 'down' : '';

  const updatePointerIndex = useCallback(
    (clientX: number, clientY: number, target: SVGSVGElement) => {
      if (!geometry || geometry.items.length === 0) return;
      const rect = target.getBoundingClientRect();
      const ctm = typeof target.getScreenCTM === 'function' ? target.getScreenCTM() : null;
      const localX = mapClientPointToViewBoxX(
        clientX,
        clientY,
        rect,
        stageSize.width,
        stageSize.height,
        ctm,
      );
      if (localX === null) return;
      const idx = findCandleIndexAtX(geometry, localX);
      if (idx >= 0) {
        setActiveIndex(idx);
      }
    },
    [geometry, stageSize.width, stageSize.height],
  );

  const handlePointer = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      updatePointerIndex(event.clientX, event.clientY, event.currentTarget);
    },
    [updatePointerIndex],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<SVGSVGElement>) => {
      const count = candles.length;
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
    [candles.length],
  );

  const tooltipStyle = useMemo(() => {
    if (!activeItem) return undefined;
    const placeLeft = activeItem.xCenter > stageSize.width * 0.58;
    if (placeLeft) {
      return { right: Math.max(12, stageSize.width - activeItem.xCenter + 14) };
    }
    return { left: Math.max(12, activeItem.xCenter + 14) };
  }, [activeItem, stageSize.width]);

  const meta = ASSET_METADATA[symbol];
  const pairLabel = activeData ? activeData.pair : `${symbol}/USDT`;

  return (
    <section className="kline-panel" aria-label={`${meta.name} OHLC candlestick chart`}>
      <div className="kline-header">
        <div>
          <div className="kline-title-row">
            <span
              className="asset-dot"
              style={{ backgroundColor: meta.accent }}
              aria-hidden="true"
            />
            <strong>{meta.name} Candlesticks</strong>
            <span className="mono">{pairLabel}</span>
            <span className="pill mono" style={{ fontSize: 10 }}>
              {activeData ? `${activeData.exchange} · ${activeData.marketType} · ${activeData.quote}` : 'OHLCV · USDT'}
            </span>
            {activeItem ? (
              <span className="pill mono" style={{ fontSize: 10 }}>
                Inspecting bar
              </span>
            ) : null}
          </div>

          <div className="kline-ohlc-bar mono">
            <span className="ohlc-item">
              <span className="ohlc-label">O</span>
              <span className="ohlc-value">{formatQuotePrice(inspectedCandle?.open ?? null)}</span>
            </span>
            <span className="ohlc-item">
              <span className="ohlc-label">H</span>
              <span className="ohlc-value">{formatQuotePrice(inspectedCandle?.high ?? null)}</span>
            </span>
            <span className="ohlc-item">
              <span className="ohlc-label">L</span>
              <span className="ohlc-value">{formatQuotePrice(inspectedCandle?.low ?? null)}</span>
            </span>
            <span className="ohlc-item">
              <span className="ohlc-label">C</span>
              <span className={`ohlc-value${candleTone ? ` ${candleTone}` : ''}`}>
                {formatQuotePrice(inspectedCandle?.close ?? null)}
              </span>
              <span className="ohlc-label">{activeData?.quote ?? 'USDT'}</span>
            </span>
            <span className="ohlc-item">
              <span className="ohlc-label">Δ</span>
              <span className={`ohlc-value${candleTone ? ` ${candleTone}` : ''}`}>
                {formatSignedPercent(candleChangePct)}
              </span>
            </span>
            <span className="ohlc-item">
              <span className="ohlc-label">VOL</span>
              <span className="ohlc-value">
                {formatBaseVolume(inspectedCandle?.volumeBase ?? null, symbol)}
              </span>
            </span>
          </div>

          <div className="chart-timestamp mono" style={{ marginTop: 4 }}>
            {inspectedCandle
              ? `Bar open ${formatUtcTimestamp(inspectedCandle.openTime)} · Local ${formatLocalTimestamp(inspectedCandle.openTime)}`
              : opened
                ? 'Waiting for verified OHLC candles'
                : 'Candles load when you open this panel'}
          </div>
        </div>

        <div className="chart-controls">
          <div className="segmented" role="group" aria-label="Select candlestick asset">
            {SUPPORTED_SYMBOLS.map((sym) => (
              <button
                key={sym}
                type="button"
                className={`segmented-btn${symbol === sym ? ' active' : ''}`}
                onClick={() => {
                  onSelectSymbol(sym);
                  setOpened(true);
                }}
                aria-pressed={symbol === sym}
              >
                {sym}
              </button>
            ))}
          </div>

          <div className="segmented" role="group" aria-label="Select candlestick interval">
            {KLINE_INTERVALS.map((iv) => (
              <button
                key={iv}
                type="button"
                className={`segmented-btn${interval === iv ? ' active' : ''}`}
                onClick={() => {
                  setInterval(iv);
                  setOpened(true);
                }}
                aria-pressed={interval === iv}
              >
                {iv.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error ? (
        <div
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
                <span className="pill mono" style={{ fontSize: 10 }}>
                  Action required · Auto-retry off
                </span>
              ) : null}
            </div>
            <p className="error-message">{error.message}</p>
            <p className="error-hint">{error.hint}</p>
          </div>
          {error.retryable ? (
            <button
              type="button"
              className="refresh-btn"
              onClick={retryKlines}
              disabled={refreshing}
            >
              {refreshing ? 'Retrying…' : 'Retry'}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="kline-stage" ref={stageRef}>
        {!opened ? (
          <div className="chart-empty">
            <p className="chart-empty-title">
              {symbol}/USDT candlesticks · {interval.toUpperCase()}
            </p>
            <p className="chart-empty-desc">
              Not loaded yet: candles are fetched only when you open this panel, so the
              page itself spends no credits on them. Picking an asset or interval above
              also loads them.
            </p>
            <button type="button" className="refresh-btn" onClick={() => setOpened(true)}>
              Load {symbol} candlesticks
            </button>
          </div>
        ) : (loading || refreshing) && !activeData ? (
          <div className="chart-empty">
            <div className="skeleton" style={{ width: '88%', height: 210 }} />
            <p className="chart-empty-desc mono">
              Fetching {symbol}/USDT {interval} candles from {KLINES_API_PATH}…
            </p>
          </div>
        ) : !activeData || !geometry ? (
          <div className="chart-empty">
            <p className="chart-empty-title">
              {error?.title ?? `${pairLabel} ${interval} candles unavailable`}
            </p>
            <p className="chart-empty-desc">
              {error?.hint ??
                error?.message ??
                'Real OHLC candles could not be loaded. Synthetic candles are never rendered.'}
            </p>
            {!error || error.retryable ? (
              <button
                type="button"
                className="refresh-btn"
                onClick={retryKlines}
                disabled={refreshing}
              >
                {refreshing ? 'Retrying…' : 'Retry'}
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {activeItem ? (
              <div className="kline-tooltip mono" style={tooltipStyle}>
                <span className="tooltip-price">
                  {formatQuotePrice(activeItem.candle.close)} {activeData.quote}
                </span>
                <span className="tooltip-meta">
                  {formatUtcTimestamp(activeItem.candle.openTime)}
                </span>
                <div className="kline-tooltip-grid">
                  <span>O: {formatQuotePrice(activeItem.candle.open)}</span>
                  <span>H: {formatQuotePrice(activeItem.candle.high)}</span>
                  <span>L: {formatQuotePrice(activeItem.candle.low)}</span>
                  <span>C: {formatQuotePrice(activeItem.candle.close)}</span>
                </div>
                <span className="tooltip-meta">
                  Vol: {formatBaseVolume(activeItem.candle.volumeBase, symbol)}
                </span>
              </div>
            ) : null}

            <svg
              className="kline-svg"
              viewBox={`0 0 ${stageSize.width} ${stageSize.height}`}
              role="img"
              tabIndex={0}
              aria-label={`${activeData.pair} ${interval} OHLC candlestick chart with ${candles.length} bars. Use left and right arrow keys to inspect individual candles.`}
              onPointerMove={handlePointer}
              onPointerDown={handlePointer}
              onPointerLeave={(event) => {
                // Lifting a finger also fires pointerleave; keep a tapped point selected on touch.
                if (event.pointerType === 'mouse') setActiveIndex(null);
              }}
              onKeyDown={handleKeyDown}
            >
              {/* Price axis quote unit */}
              <text
                x={geometry.plotRight + 8}
                y={12}
                fill="#94a3b8"
                fontSize="9.5"
                fontWeight="600"
                fontFamily="var(--font-mono)"
              >
                {activeData.quote}
              </text>

              {/* Horizontal price gridlines */}
              {geometry.yTicks.map((tick, idx) => (
                <g key={`ky-${idx}`}>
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
                    {formatQuoteAxis(tick.value)}
                  </text>
                </g>
              ))}

              {/* Separator between price and volume panes */}
              <line
                x1={geometry.plotLeft}
                y1={geometry.volTop - 6}
                x2={geometry.plotRight}
                y2={geometry.volTop - 6}
                stroke="rgba(255,255,255,0.08)"
              />
              <text
                x={geometry.plotRight + 8}
                y={geometry.volTop + 8}
                fill="#64748b"
                fontSize="10"
                fontFamily="var(--font-mono)"
              >
                VOL
              </text>

              {/* X-axis timestamps */}
              {geometry.xTicks.map((tick, idx) => (
                <text
                  key={`kx-${idx}`}
                  x={tick.x}
                  y={stageSize.height - 8}
                  textAnchor={
                    idx === 0 ? 'start' : idx === geometry.xTicks.length - 1 ? 'end' : 'middle'
                  }
                  fill="#64748b"
                  fontSize="10.5"
                  fontFamily="var(--font-mono)"
                >
                  {formatKlineAxisTime(tick.time, interval)}
                </text>
              ))}

              {/* Volume bars + Candles */}
              {geometry.items.map((item) => {
                const color = item.isUp ? '#22c55e' : '#f87171';
                const isSelected = activeItem?.index === item.index;
                return (
                  <g key={item.candle.openTime}>
                    {item.volHeight > 0 ? (
                      <rect
                        x={item.bodyX}
                        y={item.volTop}
                        width={item.bodyWidth}
                        height={item.volHeight}
                        fill={color}
                        fillOpacity={isSelected ? 0.55 : 0.22}
                      />
                    ) : null}
                    <line
                      x1={item.xCenter}
                      y1={item.highY}
                      x2={item.xCenter}
                      y2={item.lowY}
                      stroke={color}
                      strokeWidth={isSelected ? 1.8 : 1.1}
                    />
                    <rect
                      x={item.bodyX}
                      y={item.bodyTop}
                      width={item.bodyWidth}
                      height={item.bodyHeight}
                      fill={color}
                      fillOpacity={isSelected ? 1 : 0.88}
                      rx={0.5}
                    />
                  </g>
                );
              })}

              {/* Crosshair */}
              {activeItem ? (
                <g>
                  <line
                    x1={activeItem.xCenter}
                    y1={geometry.priceTop}
                    x2={activeItem.xCenter}
                    y2={geometry.volBottom}
                    stroke="rgba(241, 245, 249, 0.3)"
                    strokeDasharray="3 3"
                  />
                  <line
                    x1={geometry.plotLeft}
                    y1={activeItem.closeY}
                    x2={geometry.plotRight}
                    y2={activeItem.closeY}
                    stroke="rgba(241, 245, 249, 0.18)"
                    strokeDasharray="3 3"
                  />
                </g>
              ) : null}
            </svg>
          </>
        )}
      </div>

      <div className="chart-caption-bar mono">
        <span>
          {activeData
            ? `${candles.length} real ${interval} bars · Range ${formatQuotePrice(activeData.periodLow)} – ${formatQuotePrice(activeData.periodHigh)} ${activeData.quote} · Vol ${formatBaseVolume(activeData.periodVolumeBase, symbol)}`
            : 'Hover, drag, or use ←/→ keys to inspect candles'}
        </span>
        <span>
          {activeData && activeData.droppedInvalidCandles > 0
            ? `${activeData.droppedInvalidCandles} invalid bar(s) dropped`
            : activeResponse
              ? `Cache ${Math.round(activeResponse.cacheTtlMs / 1000)}s (${activeResponse.cached ? 'hit' : 'fetched'})`
              : 'Hover or use ←/→ keys'}
        </span>
      </div>
    </section>
  );
}
