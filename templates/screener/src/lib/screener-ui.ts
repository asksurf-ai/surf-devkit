import type { AuthBillingHint, SafeApiError } from './api-types.ts';
import type { ScreenerCategory, ScreenerRow } from './screener-types.ts';
import {
  MISSING,
  formatCompact,
  formatNumber,
  formatPrice,
  formatSignedPercent,
  formatUtcDateTime,
} from './ui/format.ts';

export const CATEGORY_LABELS: Record<ScreenerCategory, string> = {
  MEME: 'Meme',
  AI: 'AI',
  AI_AGENTS: 'AI Agents',
  L1: 'Layer 1',
  L2: 'Layer 2',
  DEFI: 'DeFi',
  GAMING: 'Gaming',
  STABLECOIN: 'Stablecoins',
  RWA: 'RWA',
  DEPIN: 'DePIN',
  SOL_ECO: 'Solana Eco',
  BASE_ECO: 'Base Eco',
  LST: 'Liquid Staking',
};

export type SortField =
  | 'rank'
  | 'symbol'
  | 'priceUsd'
  | 'change24hPct'
  | 'marketCapUsd'
  | 'volume24hUsd'
  | 'volToMcap'
  | 'fdvUsd'
  | 'circulatingSupply'
  | 'maxSupply';

export type SortDirection = 'asc' | 'desc';

export interface SortState {
  field: SortField;
  direction: SortDirection;
}

export const INITIAL_SORT: SortState = { field: 'rank', direction: 'asc' };

/**
 * The sort after a click on a column header: the same column flips direction,
 * another column starts ascending for rank and symbol, descending otherwise.
 * Pure, so React may call it twice (StrictMode) without changing the result.
 */
export function nextSortState(prev: SortState, field: SortField): SortState {
  if (prev.field === field) return { field, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
  return { field, direction: field === 'rank' || field === 'symbol' ? 'asc' : 'desc' };
}

export type DirectionFilter = 'all' | 'gainers' | 'losers';
export type MarketCapTier = 'all' | 'mega' | 'large' | 'mid' | 'small';
export type MinVolumeTier = 'all' | '10m' | '100m' | '1b';

export interface ScreenerFilters {
  query: string;
  direction: DirectionFilter;
  mcapTier: MarketCapTier;
  minVolume: MinVolumeTier;
}

export function formatPriceUsd(value: number | null): string {
  return formatPrice(value);
}

export function formatCompactUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return MISSING;
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs >= 1e6) return `${sign}$${formatCompact(abs)}`;
  if (abs >= 1000) return `${sign}$${formatNumber(abs, 0)}`;
  return `${sign}$${formatNumber(abs, 2)}`;
}

export function formatSignedPct(value: number | null): string {
  return formatSignedPercent(value, 2);
}

export function formatRatioPct(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return MISSING;
  return `${(ratio * 100).toFixed(1)}%`;
}

export function formatUtcTime(unixMs: number | null): string {
  return formatUtcDateTime(unixMs);
}

export function formatAuthBillingLabel(hint: AuthBillingHint | undefined): string {
  if (hint === 'anonymous') return 'Anonymous · daily free quota';
  if (hint === 'api-key') return 'API key · paid credit billing';
  return 'Auto · CLI key if set, else daily free quota';
}

export function rowKey(row: ScreenerRow): string {
  return `${row.rank}:${row.symbol}:${row.name}`;
}

export function tokenMonogram(symbol: string): string {
  const cleaned = symbol.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return cleaned.slice(0, 3) || '?';
}

export function computeVolToMcap(row: ScreenerRow): number | null {
  if (!Number.isFinite(row.marketCapUsd) || row.marketCapUsd <= 0) return null;
  if (row.volume24hUsd === null || !Number.isFinite(row.volume24hUsd) || row.volume24hUsd < 0) return null;
  return row.volume24hUsd / row.marketCapUsd;
}

/** Threshold below which a 24h % rounds to "0.00%" at two-decimal display precision. */
export const CHANGE_FLAT_EPSILON = 0.005;

/** Classifies a 24h % change consistently with two-decimal display ("0.00%" -> flat). */
export function classifyChange24h(changePct: number): 'up' | 'down' | 'flat' {
  if (!Number.isFinite(changePct) || Math.abs(changePct) < CHANGE_FLAT_EPSILON) return 'flat';
  return changePct > 0 ? 'up' : 'down';
}

export function applyScreenerFilters(
  rows: readonly ScreenerRow[],
  filters: ScreenerFilters,
): ScreenerRow[] {
  const q = filters.query.trim().toLowerCase();
  return rows.filter((row) => {
    if (q) {
      const sym = row.symbol.toLowerCase();
      const name = row.name.toLowerCase();
      if (!sym.includes(q) && !name.includes(q)) return false;
    }

    if (filters.direction === 'gainers' && classifyChange24h(row.change24hPct) !== 'up') return false;
    if (filters.direction === 'losers' && classifyChange24h(row.change24hPct) !== 'down') return false;

    if (filters.mcapTier === 'mega' && row.marketCapUsd < 10_000_000_000) return false;
    if (
      filters.mcapTier === 'large' &&
      (row.marketCapUsd < 1_000_000_000 || row.marketCapUsd >= 10_000_000_000)
    ) {
      return false;
    }
    if (
      filters.mcapTier === 'mid' &&
      (row.marketCapUsd < 100_000_000 || row.marketCapUsd >= 1_000_000_000)
    ) {
      return false;
    }
    if (filters.mcapTier === 'small' && row.marketCapUsd >= 100_000_000) return false;

    // An unknown volume never passes a volume floor.
    const volume = row.volume24hUsd ?? 0;
    if (filters.minVolume === '10m' && volume < 10_000_000) return false;
    if (filters.minVolume === '100m' && volume < 100_000_000) return false;
    if (filters.minVolume === '1b' && volume < 1_000_000_000) return false;

    return true;
  });
}

export function sortScreenerRows(
  rows: readonly ScreenerRow[],
  field: SortField,
  direction: SortDirection,
): ScreenerRow[] {
  const factor = direction === 'asc' ? 1 : -1;
  return rows.slice().sort((a, b) => {
    if (field === 'symbol') {
      return a.symbol.localeCompare(b.symbol) * factor || a.rank - b.rank;
    }

    const getNum = (r: ScreenerRow): number | null => {
      switch (field) {
        case 'rank':
          return r.rank;
        case 'priceUsd':
          return r.priceUsd;
        case 'change24hPct':
          return r.change24hPct;
        case 'marketCapUsd':
          return r.marketCapUsd;
        case 'volume24hUsd':
          return r.volume24hUsd;
        case 'volToMcap':
          return computeVolToMcap(r);
        case 'fdvUsd':
          return r.fdvUsd;
        case 'circulatingSupply':
          return r.circulatingSupply;
        case 'maxSupply':
          return r.maxSupply;
      }
    };

    const va = getNum(a);
    const vb = getNum(b);
    if (va === null && vb === null) return a.rank - b.rank;
    if (va === null) return 1;
    if (vb === null) return -1;
    if (va === vb) return a.rank - b.rank;
    return (va - vb) * factor;
  });
}

/** Three depth tiers for positive and negative 24h moves, plus flat. */
export type HeatmapTier = 'up-3' | 'up-2' | 'up-1' | 'flat' | 'down-1' | 'down-2' | 'down-3';

export function heatmapTier(changePct: number): HeatmapTier {
  if (!Number.isFinite(changePct) || Math.abs(changePct) < 0.25) return 'flat';
  const mag = Math.abs(changePct);
  const level = mag >= 6 ? 3 : mag >= 2 ? 2 : 1;
  return changePct > 0 ? (`up-${level}` as HeatmapTier) : (`down-${level}` as HeatmapTier);
}

export interface HeatmapRect {
  row: ScreenerRow;
  x: number;
  y: number;
  w: number;
  h: number;
  tier: HeatmapTier;
}

/**
 * Simple slice-and-dice proportional treemap using damped market cap weights
 * (pow 0.55) so BTC/ETH do not crush the rest of the top-24 universe into 1px slivers.
 */
export function computeHeatmapRects(
  rows: readonly ScreenerRow[],
  width: number,
  height: number,
  maxTiles = 24,
): HeatmapRect[] {
  const candidates = rows
    .filter((r) => Number.isFinite(r.marketCapUsd) && r.marketCapUsd > 0)
    .slice()
    .sort((a, b) => b.marketCapUsd - a.marketCapUsd)
    .slice(0, maxTiles);

  if (candidates.length === 0 || width <= 0 || height <= 0) {
    return [];
  }

  const weighted = candidates.map((row) => ({
    row,
    weight: Math.pow(row.marketCapUsd, 0.55),
  }));

  const rects: HeatmapRect[] = [];
  const gap = 3;

  function partition(
    items: Array<{ row: ScreenerRow; weight: number }>,
    x: number,
    y: number,
    w: number,
    h: number,
  ) {
    if (items.length === 0 || w <= 0 || h <= 0) return;
    if (items.length === 1) {
      const only = items[0];
      if (!only) return;
      rects.push({
        row: only.row,
        x: x + gap / 2,
        y: y + gap / 2,
        w: Math.max(2, w - gap),
        h: Math.max(2, h - gap),
        tier: heatmapTier(only.row.change24hPct),
      });
      return;
    }

    const totalWeight = items.reduce((sum, item) => sum + item.weight, 0);
    if (totalWeight <= 0) return;

    // Split items into two balanced halves by cumulative weight
    let acc = 0;
    let splitIdx = 1;
    const half = totalWeight / 2;
    for (let i = 0; i < items.length - 1; i += 1) {
      const entry = items[i];
      if (!entry) continue;
      acc += entry.weight;
      splitIdx = i + 1;
      if (acc >= half) break;
    }

    const firstHalf = items.slice(0, splitIdx);
    const secondHalf = items.slice(splitIdx);
    const firstWeight = firstHalf.reduce((sum, item) => sum + item.weight, 0);
    const ratio = firstWeight / totalWeight;

    if (w >= h) {
      const firstW = w * ratio;
      partition(firstHalf, x, y, firstW, h);
      partition(secondHalf, x + firstW, y, w - firstW, h);
    } else {
      const firstH = h * ratio;
      partition(firstHalf, x, y, w, firstH);
      partition(secondHalf, x, y + firstH, w, h - firstH);
    }
  }

  partition(weighted, 0, 0, width, height);
  return rects;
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

export function createScreenerNetworkError(): SafeApiError {
  return {
    code: 'UPSTREAM_UNAVAILABLE',
    status: 503,
    title: 'Local screener endpoint unreachable',
    message: 'Could not reach GET /api/screener on this loopback instance.',
    hint: 'Verify the local Next.js server is running on 127.0.0.1 and click Try again.',
    retryable: true,
    autoRetry: false,
  };
}

export function createScreenerHttpError(status: number): SafeApiError {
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
    title: `Screener request failed (HTTP ${status})`,
    message: 'The local /api/screener route returned an unexpected error.',
    hint: 'Retry manually once the issue is resolved.',
    retryable: status === 429 || status >= 500,
    autoRetry: false,
  };
}
