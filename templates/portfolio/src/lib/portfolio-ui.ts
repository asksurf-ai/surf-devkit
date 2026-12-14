import type { AuthBillingHint, SafeApiError } from '@/lib/api-types';
import type {
  ChainValue,
  NetWorth24h,
  NetWorthPoint,
  PortfolioHoldings,
  TokenHolding,
} from '@/lib/portfolio-types';

const usdPrecise = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const usdSmall = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
});

const usdCompact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 2,
});

const utcDayTime = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

const utcFull = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

export const ALLOCATION_COLORS = [
  '#1d4ed8',
  '#0d9488',
  '#6366f1',
  '#d97706',
  '#0284c7',
  '#7c3aed',
  '#94a3b8',
] as const;

export function formatUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (Math.abs(value) > 0 && Math.abs(value) < 1) {
    return usdSmall.format(value);
  }
  return usdPrecise.format(value);
}

const SUBSCRIPT_DIGITS = '₀₁₂₃₄₅₆₇₈₉';

/**
 * A token price. Below $0.01 it keeps 4 significant digits instead of rounding
 * to "$0.0000"; with 4 or more zeros after the decimal point the zeros are
 * counted in a subscript ("$0.0₅1234" is $0.000001234).
 */
export function formatTokenPrice(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value < 0) return '—';
  if (value === 0 || value >= 0.01) return formatUsd(value);
  const [mantissa = '', exponent = '0'] = value.toExponential(3).split('e');
  const digits = mantissa.replace('.', '').replace(/0+$/, '');
  const zeros = -Number(exponent) - 1;
  if (zeros < 4) return `$0.${'0'.repeat(zeros)}${digits}`;
  const count = String(zeros)
    .split('')
    .map((d) => SUBSCRIPT_DIGITS[Number(d)])
    .join('');
  return `$0.0${count}${digits}`;
}

export function formatAxisUsd(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 10_000) return usdCompact.format(value);
  return usdPrecise.format(value);
}

export function formatSignedUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${formatUsd(Math.abs(value))}`;
}

export function formatSignedPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${Math.abs(value).toFixed(2)}%`;
}

export function formatBalanceString(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '—';
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return trimmed;
  if (num === 0) return '0';
  // Meme-token balances run into the billions; compact them so the column stays narrow.
  if (Math.abs(num) >= 1_000_000) {
    return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(num);
  }
  if (Math.abs(num) >= 1000) {
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(num);
  }
  if (Math.abs(num) >= 1) {
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(num);
  }
  // Significant digits, so a dust balance is never rounded to "0".
  return new Intl.NumberFormat('en-US', { maximumSignificantDigits: 4 }).format(num);
}

export interface NetWorthHeadline {
  /** The big number on the card. */
  usd: number | null;
  /** Time of `usd` when it comes from the net-worth history; null for the detail total. */
  asOf: number | null;
  /** The /v1/wallet/detail total when the headline is the history value instead. */
  detailUsd: number | null;
}

/**
 * The two wallet endpoints are separate snapshots: /v1/wallet/detail carries
 * no timestamp, and on 2026-12-14 its total and the newest net-worth sample
 * differed by ~$14k (each was the stale one at some point). The 24h change and
 * the curve both come from the history, so the headline uses the history's
 * latest sample too and the three numbers agree; the detail total is shown
 * beside it, labelled as a separate snapshot.
 */
export function pickNetWorthHeadline(
  holdings: PortfolioHoldings | null,
  netWorth: NetWorth24h | null,
): NetWorthHeadline {
  const detailUsd = holdings?.totalUsd ?? null;
  if (netWorth?.endUsd != null) {
    return { usd: netWorth.endUsd, asOf: netWorth.latestTime, detailUsd };
  }
  return { usd: detailUsd, asOf: null, detailUsd: null };
}

/**
 * The card's big number and its "as of" time: the inspected (hovered or
 * keyboard-selected) sample when there is one, else the headline. Both come
 * from the same point so the label never names another sample's time.
 */
export function heroReading(
  headline: NetWorthHeadline,
  inspected: NetWorthPoint | null,
): { usd: number | null; asOf: number | null } {
  return inspected ? { usd: inspected.usdValue, asOf: inspected.time } : { usd: headline.usd, asOf: headline.asOf };
}

export function shortenAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** Chart axis label in UTC with the date, since samples can span more than a day. */
export function formatUtcAxisTime(unixMs: number): string {
  if (!Number.isFinite(unixMs)) return '—';
  return utcDayTime.format(new Date(unixMs));
}

/** Width in SVG pixels of one formatUtcAxisTime label at 10.5px monospace. */
const AXIS_LABEL_WIDTH = 'Dec 28, 23:59'.length * 6.6;
const AXIS_LABEL_GAP = 12;

/**
 * Change of one sample against the 24h baseline sample, or null when there is
 * no baseline (history shorter than 24 h) or the sample is the baseline itself.
 * The percentage is null when the baseline value is 0.
 */
export function changeVsBaseline(
  netWorth: NetWorth24h,
  point: NetWorthPoint,
): { usd: number; pct: number | null } | null {
  if (netWorth.baselineTime === null || netWorth.startUsd === null) return null;
  if (point.time === netWorth.baselineTime) return null;
  const usd = point.usdValue - netWorth.startUsd;
  return { usd, pct: netWorth.startUsd > 0 ? (usd / netWorth.startUsd) * 100 : null };
}

export function formatUtcTimestamp(unixMs: number | null): string {
  if (unixMs === null || !Number.isFinite(unixMs)) return '—';
  return `${utcFull.format(new Date(unixMs))} UTC`;
}

export function formatAuthBillingLabel(hint: AuthBillingHint | undefined): string {
  if (hint === 'anonymous') return 'Anonymous · wallet data needs an API key';
  if (hint === 'api-key') return 'API key · paid credit billing';
  return 'Auto · needs an API key or a Surf CLI login';
}

export function tokenMonogram(symbol: string): string {
  const cleaned = symbol.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return cleaned.slice(0, 3) || '?';
}

export interface AllocationSlice {
  id: string;
  label: string;
  sublabel: string | null;
  usdValue: number;
  sharePct: number;
  color: string;
  filterValue: string | null;
}

export function buildTokenAllocation(tokens: readonly TokenHolding[]): AllocationSlice[] {
  const positive = tokens.filter((t) => Number.isFinite(t.usdValue) && t.usdValue > 0);
  const total = positive.reduce((sum, t) => sum + t.usdValue, 0);
  if (total <= 0) return [];

  // Aggregate by uppercase symbol so multi-chain balances of the same asset group cleanly
  const grouped = new Map<string, { symbol: string; name: string | null; usdValue: number }>();
  for (const token of positive) {
    const key = token.symbol.toUpperCase();
    const existing = grouped.get(key);
    if (existing) {
      existing.usdValue += token.usdValue;
    } else {
      grouped.set(key, {
        symbol: token.symbol,
        name: token.name,
        usdValue: token.usdValue,
      });
    }
  }

  const sorted = Array.from(grouped.values()).sort((a, b) => b.usdValue - a.usdValue);
  const maxDirect = 6;
  const top = sorted.slice(0, maxDirect);
  const rest = sorted.slice(maxDirect);
  const restUsd = rest.reduce((sum, item) => sum + item.usdValue, 0);

  const slices: AllocationSlice[] = top.map((item, idx) => ({
    id: `token:${item.symbol.toUpperCase()}`,
    label: item.symbol,
    sublabel: item.name,
    usdValue: item.usdValue,
    sharePct: (item.usdValue / total) * 100,
    color: ALLOCATION_COLORS[idx % (ALLOCATION_COLORS.length - 1)] ?? '#1d4ed8',
    filterValue: item.symbol.toUpperCase(),
  }));

  if (restUsd > 0) {
    slices.push({
      id: 'token:OTHER',
      label: `Other (${rest.length})`,
      sublabel: null,
      usdValue: restUsd,
      sharePct: (restUsd / total) * 100,
      color: ALLOCATION_COLORS[ALLOCATION_COLORS.length - 1] ?? '#94a3b8',
      filterValue: null,
    });
  }

  return slices;
}

export function buildChainAllocation(chains: readonly ChainValue[]): AllocationSlice[] {
  const positive = chains
    .filter((c) => Number.isFinite(c.usdValue) && c.usdValue > 0)
    .slice()
    .sort((a, b) => b.usdValue - a.usdValue);
  const total = positive.reduce((sum, c) => sum + c.usdValue, 0);
  if (total <= 0) return [];

  const maxDirect = 6;
  const top = positive.slice(0, maxDirect);
  const rest = positive.slice(maxDirect);
  const restUsd = rest.reduce((sum, c) => sum + c.usdValue, 0);

  const slices: AllocationSlice[] = top.map((c, idx) => ({
    id: `chain:${c.chain.toLowerCase()}`,
    label: c.chain,
    sublabel: null,
    usdValue: c.usdValue,
    sharePct: (c.usdValue / total) * 100,
    color: ALLOCATION_COLORS[idx % (ALLOCATION_COLORS.length - 1)] ?? '#1d4ed8',
    filterValue: c.chain,
  }));

  if (restUsd > 0) {
    slices.push({
      id: 'chain:OTHER',
      label: `Other (${rest.length})`,
      sublabel: null,
      usdValue: restUsd,
      sharePct: (restUsd / total) * 100,
      color: ALLOCATION_COLORS[ALLOCATION_COLORS.length - 1] ?? '#94a3b8',
      filterValue: null,
    });
  }

  return slices;
}

export interface CurveCoord {
  x: number;
  y: number;
  point: NetWorthPoint;
}

export interface CurveGeometry {
  coords: CurveCoord[];
  linePath: string;
  areaPath: string;
  minTime: number;
  maxTime: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  yTicks: Array<{ value: number; y: number }>;
  xTicks: Array<{ time: number; x: number }>;
}

export function computeNetWorthGeometry(
  points: readonly NetWorthPoint[],
  width: number,
  height: number,
): CurveGeometry | null {
  const pad = { top: 14, right: 72, bottom: 26, left: 10 };
  if (points.length === 0 || width <= pad.left + pad.right || height <= pad.top + pad.bottom) {
    return null;
  }

  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;

  const plotLeft = pad.left;
  const plotRight = width - pad.right;
  const plotTop = pad.top;
  const plotBottom = height - pad.bottom;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  const minTime = first.time;
  const maxTime = last.time;
  const timeSpan = maxTime - minTime;

  let rawMin = first.usdValue;
  let rawMax = first.usdValue;
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i];
    if (!p) continue;
    if (p.usdValue < rawMin) rawMin = p.usdValue;
    if (p.usdValue > rawMax) rawMax = p.usdValue;
  }

  const spread = rawMax - rawMin;
  const padY = spread > 0 ? spread * 0.12 : Math.max(rawMax * 0.02, 1);
  const minY = Math.max(0, rawMin - padY);
  const maxY = rawMax + padY;
  const ySpan = maxY - minY || 1;

  const coords: CurveCoord[] = points.map((point) => {
    const xRatio = timeSpan > 0 ? (point.time - minTime) / timeSpan : 0.5;
    const yRatio = (point.usdValue - minY) / ySpan;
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

  // The first and last labels are the real first and last sample times. A middle
  // label is added only when it fits between them without overlapping.
  const fitsMiddleLabel = plotW / 2 >= AXIS_LABEL_WIDTH * 1.5 + AXIS_LABEL_GAP;
  const xTicks =
    timeSpan === 0
      ? [{ time: minTime, x: plotLeft + plotW * 0.5 }]
      : (fitsMiddleLabel ? [0, 0.5, 1] : [0, 1]).map((ratio) => ({
          time: Math.round(minTime + ratio * timeSpan),
          x: plotLeft + ratio * plotW,
        }));

  return {
    coords,
    linePath,
    areaPath,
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

export function findNearestNetWorthIndex(
  points: readonly NetWorthPoint[],
  targetTime: number,
): number {
  if (points.length === 0) return -1;
  if (points.length === 1) return 0;

  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const pt = points[mid];
    if (!pt) break;
    if (pt.time < targetTime) {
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

export function isSafeApiError(value: unknown): value is SafeApiError {
  if (value === null || typeof value !== 'object') return false;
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

export function createPortfolioNetworkError(): SafeApiError {
  return {
    code: 'UPSTREAM_UNAVAILABLE',
    status: 503,
    title: 'Local portfolio endpoint unreachable',
    message: 'Could not reach GET /api/portfolio on this loopback instance.',
    hint: 'Verify the local Next.js server is running on 127.0.0.1 and click Retry.',
    retryable: true,
    autoRetry: false,
  };
}

export function createPortfolioHttpError(status: number): SafeApiError {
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
    title: `Portfolio request failed (HTTP ${status})`,
    message: 'The local /api/portfolio route returned an unexpected error.',
    hint: 'Check the EVM address format or retry manually once resolved.',
    retryable: status === 429 || status >= 500,
    autoRetry: false,
  };
}
