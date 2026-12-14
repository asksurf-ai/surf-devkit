// Breadth summary, conclusion sentence, and column-visibility rules for the
// screener template. Pure functions, tested in tests/screener-summary.test.ts.

import type { ScreenerRow } from './screener-types.ts';
import { classifyChange24h } from './screener-ui.ts';
import { conclusion } from './ui/conclusion.ts';
import { formatSignedPercent } from './ui/format.ts';

export type ScreenerColumnKey =
  | 'rank'
  | 'symbol'
  | 'priceUsd'
  | 'change24hPct'
  | 'marketCapUsd'
  | 'volume24hUsd'
  | 'range24h'
  | 'volToMcap'
  | 'fdvUsd'
  | 'circulatingSupply'
  | 'maxSupply';

/** The 7 default visible columns on desktop. */
export const DEFAULT_VISIBLE_COLUMNS: readonly ScreenerColumnKey[] = [
  'rank',
  'symbol',
  'priceUsd',
  'change24hPct',
  'marketCapUsd',
  'volume24hUsd',
  'range24h',
];

/** The 3 core columns that stay visible on phones and cannot be hidden. */
export const PINNED_COLUMNS: readonly ScreenerColumnKey[] = ['symbol', 'priceUsd', 'change24hPct'];

/** Additional columns available in the Columns menu (hidden by default). */
export const EXTRA_COLUMNS: readonly ScreenerColumnKey[] = [
  'volToMcap',
  'fdvUsd',
  'circulatingSupply',
  'maxSupply',
];

export const ALL_COLUMN_KEYS: readonly ScreenerColumnKey[] = [
  ...DEFAULT_VISIBLE_COLUMNS,
  ...EXTRA_COLUMNS,
];

/** Toggle a column on or off; pinned core columns always remain visible. */
export function toggleColumnVisibility(
  current: readonly ScreenerColumnKey[],
  key: ScreenerColumnKey,
): ScreenerColumnKey[] {
  if (PINNED_COLUMNS.includes(key)) return current.slice();
  const has = current.includes(key);
  const nextSet = new Set(current);
  if (has) nextSet.delete(key);
  else nextSet.add(key);
  return ALL_COLUMN_KEYS.filter((k) => nextSet.has(k));
}

export interface ScreenerBreadth {
  count: number;
  gainers: number;
  losers: number;
  flat: number;
  medianChangePct: number | null;
  totalMarketCapUsd: number;
  totalVolume24hUsd: number;
}

/** Computes aggregate market cap, volume, gainers/losers/flat counts and median 24h change. */
export function screenerBreadth(rows: readonly ScreenerRow[]): ScreenerBreadth {
  let gainers = 0;
  let losers = 0;
  let flat = 0;
  let totalMarketCapUsd = 0;
  let totalVolume24hUsd = 0;
  const changes: number[] = [];

  for (const row of rows) {
    if (Number.isFinite(row.marketCapUsd)) totalMarketCapUsd += row.marketCapUsd;
    if (row.volume24hUsd !== null && Number.isFinite(row.volume24hUsd)) {
      totalVolume24hUsd += row.volume24hUsd;
    }
    if (Number.isFinite(row.change24hPct)) {
      const dir = classifyChange24h(row.change24hPct);
      if (dir === 'up') gainers += 1;
      else if (dir === 'down') losers += 1;
      else flat += 1;
      changes.push(row.change24hPct);
    }
  }

  let medianChangePct: number | null = null;
  if (changes.length > 0) {
    changes.sort((a, b) => a - b);
    const mid = Math.floor(changes.length / 2);
    medianChangePct =
      changes.length % 2 === 1
        ? (changes[mid] ?? null)
        : ((changes[mid - 1] ?? 0) + (changes[mid] ?? 0)) / 2;
  }

  return {
    count: rows.length,
    gainers,
    losers,
    flat,
    medianChangePct,
    totalMarketCapUsd,
    totalVolume24hUsd,
  };
}

/**
 * One-line breadth summary, e.g. "94 assets, 35 up, 59 down, median −0.07%."
 * Null when no rows or no finite 24h changes exist.
 */
export function screenerConclusion(rows: readonly ScreenerRow[]): string | null {
  const b = screenerBreadth(rows);
  if (b.count === 0 || b.medianChangePct === null) return null;

  const assetLabel = `${b.count} ${b.count === 1 ? 'asset' : 'assets'}`;
  const clauses: string[] = [assetLabel, `${b.gainers} up`, `${b.losers} down`];
  if (b.flat > 0) clauses.push(`${b.flat} flat`);
  clauses.push(`median ${formatSignedPercent(b.medianChangePct, 2)}`);
  return conclusion(clauses);
}
