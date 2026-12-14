import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_SORT, nextSortState, type SortState } from '../src/lib/screener-ui.ts';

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
