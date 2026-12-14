import assert from 'node:assert/strict';
import test from 'node:test';
import type { ScreenerRow } from '../src/lib/screener-types.ts';
import {
  INITIAL_SORT,
  applyScreenerFilters,
  nextSortState,
  sortScreenerRows,
  type ScreenerFilters,
  type SortState,
} from '../src/lib/screener-ui.ts';

// React StrictMode calls state updaters twice in development; a click must give
// the same state either way.
function click(prev: SortState, field: SortState['field']): SortState {
  const first = nextSortState(prev, field);
  assert.deepEqual(nextSortState(prev, field), first, 'updater must be pure');
  return first;
}

test('clicking the same column again flips the direction every time', () => {
  let sort = click(INITIAL_SORT, 'rank');
  assert.deepEqual(sort, { field: 'rank', direction: 'desc' });
  sort = click(sort, 'rank');
  assert.deepEqual(sort, { field: 'rank', direction: 'asc' });

  sort = click(sort, 'marketCapUsd');
  assert.deepEqual(sort, { field: 'marketCapUsd', direction: 'desc' });
  sort = click(sort, 'marketCapUsd');
  assert.deepEqual(sort, { field: 'marketCapUsd', direction: 'asc' });
  sort = click(sort, 'marketCapUsd');
  assert.deepEqual(sort, { field: 'marketCapUsd', direction: 'desc' });
});

test('a new column starts ascending for rank and symbol, descending for numbers', () => {
  const fromPrice: SortState = { field: 'priceUsd', direction: 'asc' };
  assert.deepEqual(click(fromPrice, 'symbol'), { field: 'symbol', direction: 'asc' });
  assert.deepEqual(click(fromPrice, 'rank'), { field: 'rank', direction: 'asc' });
  assert.deepEqual(click(INITIAL_SORT, 'change24hPct'), { field: 'change24hPct', direction: 'desc' });
});

function screenerRow(rank: number, symbol: string, volume24hUsd: number | null): ScreenerRow {
  return {
    rank,
    symbol,
    name: symbol,
    priceUsd: 1,
    change24hPct: 0,
    marketCapUsd: 1_000_000_000,
    volume24hUsd,
    high24hUsd: 1,
    low24hUsd: 1,
    fdvUsd: null,
    circulatingSupply: null,
    maxSupply: null,
    projectId: null,
  };
}

test('an unknown 24h volume sorts last either way and never passes a volume floor', () => {
  const rows = [screenerRow(1, 'LOW', 20_000_000), screenerRow(2, 'FUND', null), screenerRow(3, 'HIGH', 500_000_000)];
  const symbols = (list: ScreenerRow[]) => list.map((r) => r.symbol);

  assert.deepEqual(symbols(sortScreenerRows(rows, 'volume24hUsd', 'desc')), ['HIGH', 'LOW', 'FUND']);
  assert.deepEqual(symbols(sortScreenerRows(rows, 'volume24hUsd', 'asc')), ['LOW', 'HIGH', 'FUND']);
  assert.deepEqual(symbols(sortScreenerRows(rows, 'volToMcap', 'asc')), ['LOW', 'HIGH', 'FUND']);

  const filters: ScreenerFilters = { query: '', direction: 'all', mcapTier: 'all', minVolume: 'all' };
  assert.deepEqual(symbols(applyScreenerFilters(rows, filters)), ['LOW', 'FUND', 'HIGH']);
  assert.deepEqual(symbols(applyScreenerFilters(rows, { ...filters, minVolume: '10m' })), ['LOW', 'HIGH']);
});
