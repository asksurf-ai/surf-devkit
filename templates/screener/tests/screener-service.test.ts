import assert from 'node:assert/strict';
import test from 'node:test';
import { SCREENER_REQUEST_TAG } from '../src/lib/screener-types.ts';
import { createScreenerApi } from '../src/lib/server/screener-service.ts';
import { blockedRequests, cliRequest, envelope, fakeSurf, surfError, testOptions, uiRequest } from './api-test-helpers.ts';

// Synthetic /v1/market/ranking rows (USD, change in percent).
function row(rank: number, symbol: string, overrides: Record<string, unknown> = {}) {
  return {
    rank,
    symbol,
    name: `${symbol} Token`,
    image: 'https://images.example/logo.png',
    price_usd: 2,
    change_24h_pct: -1.5,
    market_cap_usd: 1_000_000,
    volume_24h_usd: 50_000,
    high_24h: 2.1,
    low_24h: 1.9,
    fdv: 2_000_000,
    id: `project-${symbol}`,
    ...overrides,
  };
}

test('loads the fixed top-100 universe and maps rows without external images', async () => {
  const surf = fakeSurf({
    '/v1/market/ranking': () => envelope([row(2, 'BBB', { change_24h_pct: 0, fdv: undefined, id: '' }), row(1, 'AAA')]),
  });
  const result = await createScreenerApi(surf.client, testOptions()).handle(uiRequest('/api/screener', SCREENER_REQUEST_TAG));
  assert.deepEqual(surf.calls, [
    { path: '/v1/market/ranking', params: { sort_by: 'market_cap', order: 'desc', limit: 100, offset: 0 } },
  ]);
  assert.ok(result.body.ok);
  const { rows, category, droppedInvalidRows } = result.body.data;
  assert.equal(category, null);
  assert.equal(droppedInvalidRows, 0);
  assert.deepEqual(rows.map((r) => r.symbol), ['AAA', 'BBB']);
  assert.equal(rows[1]?.change24hPct, 0);
  assert.equal(rows[1]?.fdvUsd, null);
  assert.equal(rows[1]?.projectId, null);
  assert.ok(!JSON.stringify(result.body).includes('images.example'));
});

test('passes a whitelisted category and keys the cache by it', async () => {
  const surf = fakeSurf({ '/v1/market/ranking': () => envelope([row(1, 'AAA')]) });
  const api = createScreenerApi(surf.client, testOptions());
  const result = await api.handle(cliRequest('/api/screener?category=DEFI'));
  assert.ok(result.body.ok);
  assert.equal(result.body.data.category, 'DEFI');
  assert.equal(surf.calls[0]?.params.category, 'DEFI');
  await api.handle(cliRequest('/api/screener'));
  await api.handle(cliRequest('/api/screener?category=DEFI'));
  assert.equal(surf.calls.length, 2);
});

test('rows whose required numbers are missing (reported upstream as 0) are dropped, not shown as 0', async () => {
  const surf = fakeSurf({
    '/v1/market/ranking': () =>
      envelope([
        row(1, 'OK'),
        row(2, 'NOPRICE', { price_usd: 0 }),
        row(3, 'NOCAP', { market_cap_usd: 0 }),
        row(5, 'NOCHANGE', { change_24h_pct: 'n/a' }),
        row(6, '', {}),
        'garbage',
      ]),
  });
  const result = await createScreenerApi(surf.client, testOptions()).handle(cliRequest('/api/screener'));
  assert.ok(result.body.ok);
  assert.deepEqual(result.body.data.rows.map((r) => r.symbol), ['OK']);
  assert.equal(result.body.data.droppedInvalidRows, 5);
});

test('a token with 0 24h volume is kept with an unknown volume', async () => {
  // Shaped like the real rank-39 row: a tokenized fund that does not trade on exchanges.
  const fund = row(2, 'FUND', { price_usd: 1, change_24h_pct: 0, volume_24h_usd: 0, high_24h: 1, low_24h: 1 });
  const surf = fakeSurf({ '/v1/market/ranking': () => envelope([row(1, 'OK'), fund]) });
  const result = await createScreenerApi(surf.client, testOptions()).handle(cliRequest('/api/screener'));
  assert.ok(result.body.ok);
  assert.deepEqual(result.body.data.rows.map((r) => [r.symbol, r.volume24hUsd]), [
    ['OK', 50_000],
    ['FUND', null],
  ]);
  assert.equal(result.body.data.droppedInvalidRows, 0);
});

test('an empty list is a valid empty result; a malformed body is INVALID_DATA', async () => {
  const empty = fakeSurf({ '/v1/market/ranking': () => envelope(null) });
  const ok = await createScreenerApi(empty.client, testOptions()).handle(cliRequest('/api/screener?category=LST'));
  assert.equal(ok.status, 200);
  assert.ok(ok.body.ok);
  assert.deepEqual(ok.body.data.rows, []);

  const broken = fakeSurf({ '/v1/market/ranking': () => ({ data: { rows: [] } }) });
  const bad = await createScreenerApi(broken.client, testOptions()).handle(cliRequest('/api/screener'));
  assert.equal(bad.status, 502);
  assert.equal(bad.body.error?.code, 'INVALID_DATA');
});

test('rejects unknown categories, client-side filter parameters and cross-site calls before the SDK', async () => {
  const surf = fakeSurf({ '/v1/market/ranking': () => envelope([]) });
  const api = createScreenerApi(surf.client, testOptions());
  for (const query of ['/api/screener?category=defi', '/api/screener?category=NFT', '/api/screener?sort=change_24h', '/api/screener?limit=500']) {
    assert.equal((await api.handle(cliRequest(query))).status, 400, query);
  }
  for (const request of Object.values(blockedRequests('/api/screener', SCREENER_REQUEST_TAG))) {
    assert.equal((await api.handle(request)).status, 403);
  }
  assert.equal(surf.calls.length, 0);
});

test('maps upstream failures safely', async () => {
  const surf = fakeSurf({
    '/v1/market/ranking': () => {
      throw surfError(503);
    },
  });
  const result = await createScreenerApi(surf.client, testOptions()).handle(cliRequest('/api/screener'));
  assert.equal(result.status, 502);
  assert.equal(result.body.error?.code, 'UPSTREAM_UNAVAILABLE');
});
