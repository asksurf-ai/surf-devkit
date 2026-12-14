import assert from 'node:assert/strict';
import test from 'node:test';
import type { ScreenerRow } from '../src/lib/screener-types.ts';
import {
  DEFAULT_VISIBLE_COLUMNS,
  screenerBreadth,
  screenerConclusion,
  toggleColumnVisibility,
} from '../src/lib/screener-summary.ts';
import { applyScreenerFilters, computeHeatmapRects, heatmapTier } from '../src/lib/screener-ui.ts';

function makeRow(rank: number, symbol: string, change24hPct: number, marketCapUsd = 1e9): ScreenerRow {
  return {
    rank,
    symbol,
    name: `${symbol} Token`,
    priceUsd: 10,
    change24hPct,
    marketCapUsd,
    volume24hUsd: 50_000_000,
    high24hUsd: 11,
    low24hUsd: 9,
    fdvUsd: 2e9,
    circulatingSupply: 1e8,
    maxSupply: 2e8,
    projectId: null,
  };
}

test('screenerConclusion computes counts and exact median (odd and even)', () => {
  // 4 rows: 1 up (+3.0), 3 down (-4.0, -0.10, -0.04) -> median = (-0.10 + -0.04) / 2 = -0.07%
  const evenRows = [
    makeRow(1, 'A', 3.0),
    makeRow(2, 'B', -4.0),
    makeRow(3, 'C', -0.1),
    makeRow(4, 'D', -0.04),
  ];
  assert.equal(screenerConclusion(evenRows), '4 assets, 1 up, 3 down, median −0.07%.');

  // 3 rows with 1 flat: -2.0, 0, +5.0 -> median = 0.00%
  const withFlat = [makeRow(1, 'A', -2.0), makeRow(2, 'B', 0), makeRow(3, 'C', 5.0)];
  assert.equal(screenerConclusion(withFlat), '3 assets, 1 up, 1 down, 1 flat, median 0.00%.');

  // 1 positive row
  const single = [makeRow(1, 'BTC', 2.45)];
  assert.equal(screenerConclusion(single), '1 asset, 1 up, 0 down, median +2.45%.');

  // Empty -> null (never show partial sentence)
  assert.equal(screenerConclusion([]), null);
});

test('changes that round to 0.00% (|pct| < 0.005) count as flat and fail gainers/losers filters', () => {
  const rows = [
    makeRow(1, 'UP', 0.005),
    makeRow(2, 'TINY_POS', 0.004),
    makeRow(3, 'TINY_NEG', -0.004),
    makeRow(4, 'ZERO', 0),
    makeRow(5, 'DOWN', -0.005),
  ];

  const b = screenerBreadth(rows);
  assert.equal(b.gainers, 1);
  assert.equal(b.losers, 1);
  assert.equal(b.flat, 3);
  assert.equal(screenerConclusion(rows), '5 assets, 1 up, 1 down, 3 flat, median 0.00%.');

  const base = { query: '', direction: 'all' as const, mcapTier: 'all' as const, minVolume: 'all' as const };
  assert.deepEqual(
    applyScreenerFilters(rows, { ...base, direction: 'gainers' }).map((r) => r.symbol),
    ['UP'],
  );
  assert.deepEqual(
    applyScreenerFilters(rows, { ...base, direction: 'losers' }).map((r) => r.symbol),
    ['DOWN'],
  );
});

test('screenerBreadth sums market cap and ignores null volumes safely', () => {
  const rows: ScreenerRow[] = [
    { ...makeRow(1, 'A', 1, 100), volume24hUsd: 20 },
    { ...makeRow(2, 'B', -1, 300), volume24hUsd: null },
  ];
  const b = screenerBreadth(rows);
  assert.equal(b.totalMarketCapUsd, 400);
  assert.equal(b.totalVolume24hUsd, 20);
  assert.equal(b.gainers, 1);
  assert.equal(b.losers, 1);
});

test('heatmapTier classifies 24h moves into 3 depth steps per side plus flat', () => {
  assert.equal(heatmapTier(0), 'flat');
  assert.equal(heatmapTier(0.24), 'flat');
  assert.equal(heatmapTier(-0.24), 'flat');
  assert.equal(heatmapTier(0.25), 'up-1');
  assert.equal(heatmapTier(1.99), 'up-1');
  assert.equal(heatmapTier(2.0), 'up-2');
  assert.equal(heatmapTier(5.99), 'up-2');
  assert.equal(heatmapTier(6.0), 'up-3');
  assert.equal(heatmapTier(-0.25), 'down-1');
  assert.equal(heatmapTier(-2.0), 'down-2');
  assert.equal(heatmapTier(-6.0), 'down-3');
  assert.equal(heatmapTier(Number.NaN), 'flat');
});

test('computeHeatmapRects caps tiles to the top 24 by market cap', () => {
  const rows = Array.from({ length: 40 }, (_, i) => makeRow(i + 1, `T${i + 1}`, (i % 7) - 3, (40 - i) * 1e9));
  const rects = computeHeatmapRects(rows, 1000, 160, 24);
  assert.equal(rects.length, 24);
  assert.ok(rects.every((r) => r.w > 0 && r.h > 0));
});

test('column visibility defaults to 7 columns and keeps core columns pinned', () => {
  assert.equal(DEFAULT_VISIBLE_COLUMNS.length, 7);
  // Adding an optional column preserves canonical order
  const withFdv = toggleColumnVisibility(DEFAULT_VISIBLE_COLUMNS, 'fdvUsd');
  assert.equal(withFdv.length, 8);
  assert.ok(withFdv.includes('fdvUsd'));
  // Removing it returns to 7
  const back = toggleColumnVisibility(withFdv, 'fdvUsd');
  assert.deepEqual(back, [...DEFAULT_VISIBLE_COLUMNS]);
  // Core mobile columns cannot be hidden
  assert.deepEqual(toggleColumnVisibility(DEFAULT_VISIBLE_COLUMNS, 'symbol'), [...DEFAULT_VISIBLE_COLUMNS]);
  assert.deepEqual(toggleColumnVisibility(DEFAULT_VISIBLE_COLUMNS, 'priceUsd'), [...DEFAULT_VISIBLE_COLUMNS]);
  assert.deepEqual(toggleColumnVisibility(DEFAULT_VISIBLE_COLUMNS, 'change24hPct'), [...DEFAULT_VISIBLE_COLUMNS]);
});
