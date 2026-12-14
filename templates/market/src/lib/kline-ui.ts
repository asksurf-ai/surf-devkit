import type { SafeApiError } from './api-types.ts';
import type { Candle, KlineInterval } from './klines-types.ts';
import { formatSignedPercent } from './ui/format.ts';

/** Phone charts draw at most this many recent candles so bodies stay legible. */
export const MOBILE_CANDLE_LIMIT = 60;

const quotePrecise = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const quoteSubUnit = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
});

const quoteAxisCompact = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const volumeCompact = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 2,
});

const volumePrecise = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const utcDayFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: '2-digit',
  timeZone: 'UTC',
});

const utcDayHourFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

export function formatQuotePrice(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return '—';
  }
  if (Math.abs(value) < 1) {
    return quoteSubUnit.format(value);
  }
  return quotePrecise.format(value);
}

export function formatQuoteAxis(value: number): string {
  if (!Number.isFinite(value)) {
    return '—';
  }
  if (Math.abs(value) >= 1000) {
    return quoteAxisCompact.format(value);
  }
  return formatQuotePrice(value);
}

export function formatBaseVolume(value: number | null, symbol: string): string {
  if (value === null || !Number.isFinite(value)) {
    return '—';
  }
  const formatted = Math.abs(value) >= 1000 ? volumeCompact.format(value) : volumePrecise.format(value);
  return `${formatted} ${symbol}`;
}

export function formatKlineAxisTime(unixMs: number, interval: KlineInterval): string {
  if (!Number.isFinite(unixMs)) {
    return '—';
  }
  const date = new Date(unixMs);
  if (interval === '1d') {
    return utcDayFormatter.format(date);
  }
  return utcDayHourFormatter.format(date);
}

/** Approximate glyph width of the 10.5px monospace axis labels. */
const AXIS_LABEL_CHAR_WIDTH = 6.6;
/** Minimum empty space between two neighbouring axis labels. */
const AXIS_LABEL_GAP = 12;

/** Rendered width, in SVG pixels, of one x-axis time label for this interval. */
export function klineAxisLabelWidth(interval: KlineInterval): number {
  return formatKlineAxisTime(Date.UTC(2026, 11, 28, 23, 59), interval).length * AXIS_LABEL_CHAR_WIDTH;
}

/**
 * Where to put x-axis labels, as fractions of the plot width: as many as fit
 * (up to five) without overlapping. The first label is left-aligned, the last
 * right-aligned and the rest centred, so the first gap needs 1.5 label widths.
 */
export function xTickRatios(plotWidth: number, labelWidth: number): number[] {
  for (let count = 5; count >= 3; count -= 1) {
    const spacing = plotWidth / (count - 1);
    if (spacing >= labelWidth * 1.5 + AXIS_LABEL_GAP) {
      return Array.from({ length: count }, (_, i) => i / (count - 1));
    }
  }
  return plotWidth >= labelWidth * 2 + AXIS_LABEL_GAP ? [0, 1] : [1];
}

/**
 * The query string for the /api/klines request a render should make, or null
 * for none. Candles load only after the user opens the candlestick panel, so a
 * page load spends nothing on them; a manual refresh adds refresh=1.
 */
export function plannedKlineQuery(options: {
  opened: boolean;
  symbol: string;
  interval: KlineInterval;
  manualRefresh: boolean;
}): string | null {
  if (!options.opened) return null;
  const params = new URLSearchParams({ symbol: options.symbol, interval: options.interval });
  if (options.manualRefresh) params.set('refresh', '1');
  return params.toString();
}

export function isSafeApiError(value: unknown): value is SafeApiError {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const c = value as Record<string, unknown>;
  return (
    typeof c.code === 'string' &&
    typeof c.status === 'number' &&
    typeof c.title === 'string' &&
    typeof c.message === 'string' &&
    typeof c.hint === 'string' &&
    typeof c.retryable === 'boolean'
  );
}

export function createKlineNetworkError(): SafeApiError {
  return {
    code: 'UPSTREAM_UNAVAILABLE',
    status: 503,
    title: 'Local klines endpoint unreachable',
    message: 'Could not reach GET /api/klines on this loopback instance.',
    hint: 'Verify the local Next.js server is running on 127.0.0.1 and click Retry.',
    retryable: true,
    autoRetry: false,
  };
}

export function createKlineHttpError(status: number): SafeApiError {
  const code =
    status === 400
      ? 'BAD_REQUEST'
      : status === 401
        ? 'UNAUTHORIZED'
        : status === 402
          ? 'QUOTA_EXCEEDED'
          : status === 403
            ? 'FORBIDDEN'
            : status === 429
              ? 'RATE_LIMITED'
              : 'UPSTREAM_UNAVAILABLE';
  return {
    code,
    status,
    title: `Klines request failed (HTTP ${status})`,
    message: 'The local /api/klines route returned an unexpected error.',
    hint: 'Retry manually once the issue is resolved.',
    retryable: status === 429 || status >= 500,
    autoRetry: false,
  };
}

export interface CandleRenderItem {
  index: number;
  candle: Candle;
  xCenter: number;
  bodyX: number;
  bodyWidth: number;
  openY: number;
  closeY: number;
  highY: number;
  lowY: number;
  bodyTop: number;
  bodyHeight: number;
  isUp: boolean;
  volTop: number;
  volHeight: number;
}

export interface CandlestickGeometry {
  items: CandleRenderItem[];
  plotLeft: number;
  plotRight: number;
  priceTop: number;
  priceBottom: number;
  volTop: number;
  volBottom: number;
  yTicks: Array<{ value: number; y: number }>;
  xTicks: Array<{ time: number; x: number }>;
}

export function computeCandlestickGeometry(
  candles: readonly Candle[],
  width: number,
  height: number,
  xLabelWidth: number,
): CandlestickGeometry | null {
  const pad = { top: 18, right: 82, bottom: 30, left: 14 };
  if (candles.length === 0 || width <= pad.left + pad.right || height <= pad.top + pad.bottom + 40) {
    return null;
  }

  const plotLeft = pad.left;
  const plotRight = width - pad.right;
  const plotWidth = plotRight - plotLeft;

  const totalPlotHeight = height - pad.top - pad.bottom;
  const volGap = 12;
  const volHeightMax = Math.max(36, Math.floor(totalPlotHeight * 0.2));
  const priceTop = pad.top;
  const priceBottom = height - pad.bottom - volHeightMax - volGap;
  const priceHeight = Math.max(40, priceBottom - priceTop);
  const volTop = priceBottom + volGap;
  const volBottom = height - pad.bottom;

  let minLow = Number.POSITIVE_INFINITY;
  let maxHigh = Number.NEGATIVE_INFINITY;
  let maxVol = 0;

  for (const c of candles) {
    if (c.low < minLow) minLow = c.low;
    if (c.high > maxHigh) maxHigh = c.high;
    if (c.volumeBase > maxVol) maxVol = c.volumeBase;
  }

  if (!Number.isFinite(minLow) || !Number.isFinite(maxHigh)) {
    return null;
  }

  const spread = maxHigh - minLow;
  const padY = spread > 0 ? spread * 0.08 : Math.max(maxHigh * 0.01, 1);
  const minY = Math.max(0, minLow - padY);
  const maxY = maxHigh + padY;
  const ySpan = maxY - minY || 1;

  const count = candles.length;
  const slotWidth = plotWidth / count;
  const bodyWidth = Math.max(1.5, Math.min(12, slotWidth * 0.68));

  const priceToY = (price: number) => priceBottom - ((price - minY) / ySpan) * priceHeight;

  const items: CandleRenderItem[] = candles.map((candle, index) => {
    const xCenter = plotLeft + (index + 0.5) * slotWidth;
    const openY = priceToY(candle.open);
    const closeY = priceToY(candle.close);
    const highY = priceToY(candle.high);
    const lowY = priceToY(candle.low);
    const bodyTop = Math.min(openY, closeY);
    const bodyHeight = Math.max(1.5, Math.abs(closeY - openY));
    const isUp = candle.close >= candle.open;
    const volRatio = maxVol > 0 ? candle.volumeBase / maxVol : 0;
    const vh = Math.max(0, volRatio * volHeightMax);

    return {
      index,
      candle,
      xCenter,
      bodyX: xCenter - bodyWidth / 2,
      bodyWidth,
      openY,
      closeY,
      highY,
      lowY,
      bodyTop,
      bodyHeight,
      isUp,
      volTop: volBottom - vh,
      volHeight: vh,
    };
  });

  const yTickCount = 4;
  const yTicks: Array<{ value: number; y: number }> = [];
  for (let i = 0; i <= yTickCount; i += 1) {
    const ratio = i / yTickCount;
    yTicks.push({
      value: minY + ratio * ySpan,
      y: priceBottom - ratio * priceHeight,
    });
  }

  const xTicks: Array<{ time: number; x: number }> = [];
  const xTickSlots = count === 1 ? [0] : xTickRatios(plotWidth, xLabelWidth);
  const seenIdx = new Set<number>();
  for (const ratio of xTickSlots) {
    const idx = Math.min(count - 1, Math.max(0, Math.round(ratio * (count - 1))));
    if (seenIdx.has(idx)) continue;
    seenIdx.add(idx);
    const item = items[idx];
    if (item) {
      xTicks.push({ time: item.candle.openTime, x: item.xCenter });
    }
  }

  return {
    items,
    plotLeft,
    plotRight,
    priceTop,
    priceBottom,
    volTop,
    volBottom,
    yTicks,
    xTicks,
  };
}

export interface SvgAffineMatrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export interface SvgClientRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Converts browser client coordinates into SVG viewBox X coordinates.
 * Prefers the exact inverse of svg.getScreenCTM(); falls back to inverting
 * SVG's default preserveAspectRatio="xMidYMid meet" letterbox transform.
 */
export function mapClientPointToViewBoxX(
  clientX: number,
  clientY: number,
  rect: SvgClientRect,
  viewBoxWidth: number,
  viewBoxHeight: number,
  screenCtm: SvgAffineMatrix | null,
): number | null {
  if (screenCtm) {
    const det = screenCtm.a * screenCtm.d - screenCtm.b * screenCtm.c;
    if (Number.isFinite(det) && Math.abs(det) > 1e-12) {
      const dx = clientX - screenCtm.e;
      const dy = clientY - screenCtm.f;
      const x = (screenCtm.d * dx - screenCtm.c * dy) / det;
      if (Number.isFinite(x)) {
        return x;
      }
    }
  }

  if (rect.width <= 0 || rect.height <= 0 || viewBoxWidth <= 0 || viewBoxHeight <= 0) {
    return null;
  }

  const scale = Math.min(rect.width / viewBoxWidth, rect.height / viewBoxHeight);
  if (!Number.isFinite(scale) || scale <= 0) {
    return null;
  }
  const renderedWidth = viewBoxWidth * scale;
  const offsetX = (rect.width - renderedWidth) / 2;
  return (clientX - rect.left - offsetX) / scale;
}

export function findCandleIndexAtX(
  geometry: Pick<CandlestickGeometry, 'items' | 'plotLeft' | 'plotRight'>,
  viewBoxX: number,
): number {
  const count = geometry.items.length;
  if (count === 0) return -1;
  const plotW = geometry.plotRight - geometry.plotLeft;
  if (plotW <= 0) return 0;
  const clampedX = Math.max(geometry.plotLeft, Math.min(geometry.plotRight, viewBoxX));
  const ratio = (clampedX - geometry.plotLeft) / plotW;
  return Math.min(count - 1, Math.max(0, Math.floor(ratio * count)));
}

/**
 * Slices candles for rendering: desktop draws the full series, phones draw
 * only the most recent `limit` bars (default 60) so wicks and bodies remain legible.
 */
export function selectVisibleCandles(
  candles: readonly Candle[],
  compact: boolean,
  limit = MOBILE_CANDLE_LIMIT,
): readonly Candle[] {
  if (!compact || limit <= 0 || candles.length <= limit) return candles;
  return candles.slice(-limit);
}

/**
 * Y-axis domain covering every candle's wick (low..high) with 8% vertical padding.
 * Undefined for an empty series.
 */
export function candlePriceDomain(candles: readonly Candle[]): [number, number] | undefined {
  if (candles.length === 0) return undefined;
  let minLow = Number.POSITIVE_INFINITY;
  let maxHigh = Number.NEGATIVE_INFINITY;
  for (const c of candles) {
    if (c.low < minLow) minLow = c.low;
    if (c.high > maxHigh) maxHigh = c.high;
  }
  if (!Number.isFinite(minLow) || !Number.isFinite(maxHigh)) return undefined;
  const spread = maxHigh - minLow;
  const pad = spread > 0 ? spread * 0.08 : Math.max(Math.abs(maxHigh) * 0.01, 1);
  return [Math.max(0, minLow - pad), maxHigh + pad];
}

export interface CandleSummary {
  open: number;
  openTime: number;
  close: number;
  closeTime: number;
  high: number;
  highTime: number;
  low: number;
  lowTime: number;
  changeAbs: number | null;
  changePct: number | null;
}

/** Open of the first bar, close of the last, and the bars holding the window's wick high and low. */
export function summarizeCandles(candles: readonly Candle[]): CandleSummary | null {
  const first = candles[0];
  const last = candles[candles.length - 1];
  if (!first || !last) return null;

  let high = first.high;
  let highTime = first.openTime;
  let low = first.low;
  let lowTime = first.openTime;

  for (let i = 1; i < candles.length; i += 1) {
    const c = candles[i];
    if (!c) continue;
    if (c.high > high) {
      high = c.high;
      highTime = c.openTime;
    }
    if (c.low < low) {
      low = c.low;
      lowTime = c.openTime;
    }
  }

  const hasDelta = first.open > 0;
  const changeAbs = hasDelta ? last.close - first.open : null;
  const changePct = hasDelta ? ((last.close - first.open) / first.open) * 100 : null;

  return {
    open: first.open,
    openTime: first.openTime,
    close: last.close,
    closeTime: last.openTime,
    high,
    highTime,
    low,
    lowTime,
    changeAbs,
    changePct,
  };
}

/** What a hovered candle means for the tooltip: period extreme, or its close-vs-open move. */
export function describeCandle(candle: Candle, summary: CandleSummary): string {
  if (candle.openTime === summary.highTime) return 'Window high';
  if (candle.openTime === summary.lowTime) return 'Window low';
  if (candle.openTime === summary.openTime) return 'Window open';
  if (candle.open <= 0) return 'Bar close';
  const pct = ((candle.close - candle.open) / candle.open) * 100;
  return `${formatSignedPercent(pct)} on this bar`;
}
