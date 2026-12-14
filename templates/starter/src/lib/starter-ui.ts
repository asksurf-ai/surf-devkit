import type { AuthBillingHint, SafeApiError } from '@/lib/api-types';
import type { PricePoint } from '@/lib/starter-types';

const usdPrecise = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const usdCompactAxis = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const utcDateShort = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: '2-digit',
  timeZone: 'UTC',
});

const utcDateTime = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

export function formatUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return '—';
  }
  return usdPrecise.format(value);
}

export function formatAxisUsd(value: number): string {
  if (!Number.isFinite(value)) {
    return '—';
  }
  return Math.abs(value) >= 1000 ? usdCompactAxis.format(value) : usdPrecise.format(value);
}

export function formatSignedPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return '—';
  }
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${Math.abs(value).toFixed(2)}%`;
}

export function formatUtcTimestamp(unixMs: number | null): string {
  if (unixMs === null || !Number.isFinite(unixMs)) {
    return '—';
  }
  return `${utcDateTime.format(new Date(unixMs))} UTC`;
}

export function formatUtcDay(unixMs: number): string {
  if (!Number.isFinite(unixMs)) {
    return '—';
  }
  return utcDateShort.format(new Date(unixMs));
}

export function formatLocalTime(unixMs: number | null): string {
  if (unixMs === null || !Number.isFinite(unixMs)) {
    return '—';
  }
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(unixMs));
}

export function formatAuthBillingLabel(hint: AuthBillingHint | undefined): string {
  if (hint === 'anonymous') {
    return 'Anonymous · daily free quota';
  }
  if (hint === 'api-key') {
    return 'API key · paid credit billing';
  }
  return 'Auto · CLI key if set, else daily free quota';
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

export function createNetworkError(path: string): SafeApiError {
  return {
    code: 'UPSTREAM_UNAVAILABLE',
    status: 503,
    title: 'Local server unreachable',
    message: `Could not reach GET ${path} on this loopback instance.`,
    hint: 'Confirm the local Next.js server is running on 127.0.0.1 and click Retry.',
    retryable: true,
    autoRetry: false,
  };
}

export function createUnexpectedHttpError(status: number): SafeApiError {
  const code =
    status === 400
      ? 'BAD_REQUEST'
      : status === 401
        ? 'UNAUTHORIZED'
        : status === 402
          ? 'QUOTA_EXCEEDED'
          : status === 403
            ? 'FORBIDDEN'
            : status === 404
              ? 'NOT_FOUND'
              : status === 429
                ? 'RATE_LIMITED'
                : 'UPSTREAM_UNAVAILABLE';
  return {
    code,
    status,
    title: `Request failed (HTTP ${status})`,
    message: 'The local API route returned an unexpected response.',
    hint: 'Review server logs or retry manually once resolved.',
    retryable: status === 429 || status >= 500,
    autoRetry: false,
  };
}

export interface SparkCoord {
  x: number;
  y: number;
  point: PricePoint;
}

export interface SparkGeometry {
  coords: SparkCoord[];
  linePath: string;
  areaPath: string;
  minY: number;
  maxY: number;
  minTime: number;
  maxTime: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  yTicks: Array<{ value: number; y: number }>;
  xTicks: Array<{ time: number; x: number }>;
}

export function computeSparkGeometry(
  points: readonly PricePoint[],
  width: number,
  height: number,
): SparkGeometry | null {
  const pad = { top: 14, right: 68, bottom: 26, left: 10 };
  if (points.length === 0 || width <= pad.left + pad.right || height <= pad.top + pad.bottom) {
    return null;
  }

  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) {
    return null;
  }

  const plotLeft = pad.left;
  const plotRight = width - pad.right;
  const plotTop = pad.top;
  const plotBottom = height - pad.bottom;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  const minTime = first.time;
  const maxTime = last.time;
  const timeSpan = maxTime - minTime;

  let rawMin = first.price;
  let rawMax = first.price;
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i];
    if (!p) continue;
    if (p.price < rawMin) rawMin = p.price;
    if (p.price > rawMax) rawMax = p.price;
  }

  const spread = rawMax - rawMin;
  const padY = spread > 0 ? spread * 0.12 : Math.max(rawMax * 0.01, 1);
  const minY = Math.max(0, rawMin - padY);
  const maxY = rawMax + padY;
  const ySpan = maxY - minY || 1;

  const coords: SparkCoord[] = points.map((point) => {
    const xRatio = timeSpan > 0 ? (point.time - minTime) / timeSpan : 0.5;
    const yRatio = (point.price - minY) / ySpan;
    return {
      x: plotLeft + xRatio * plotW,
      y: plotBottom - yRatio * plotH,
      point,
    };
  });

  let linePath = '';
  let areaPath = '';
  if (coords.length >= 2) {
    linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(2)},${c.y.toFixed(2)}`)
      .join(' ');
    const start = coords[0];
    const end = coords[coords.length - 1];
    if (start && end) {
      areaPath = `${linePath} L${end.x.toFixed(2)},${plotBottom.toFixed(2)} L${start.x.toFixed(2)},${plotBottom.toFixed(2)} Z`;
    }
  }

  const yTicks = [0, 0.5, 1].map((ratio) => ({
    value: minY + ratio * ySpan,
    y: plotBottom - ratio * plotH,
  }));

  const xTicks =
    timeSpan === 0
      ? [{ time: minTime, x: plotLeft + plotW * 0.5 }]
      : [0, 0.5, 1].map((ratio) => ({
          time: Math.round(minTime + ratio * timeSpan),
          x: plotLeft + ratio * plotW,
        }));

  return {
    coords,
    linePath,
    areaPath,
    minY,
    maxY,
    minTime,
    maxTime,
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
    yTicks,
    xTicks,
  };
}

export function findNearestIndex(points: readonly PricePoint[], targetTime: number): number {
  if (points.length === 0) return -1;
  if (points.length === 1) return 0;

  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const midPt = points[mid];
    if (!midPt) break;
    if (midPt.time < targetTime) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo === 0) return 0;
  const curr = points[lo];
  const prev = points[lo - 1];
  if (!curr || !prev) return lo;
  return Math.abs(curr.time - targetTime) < Math.abs(prev.time - targetTime) ? lo : lo - 1;
}
