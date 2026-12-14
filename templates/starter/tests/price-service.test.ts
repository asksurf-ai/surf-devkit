import assert from 'node:assert/strict';
import test from 'node:test';
import { PRICE_REQUEST_TAG } from '../src/lib/starter-types.ts';
import { createPriceApi } from '../src/lib/server/price-service.ts';
import { NOW, blockedRequests, cliRequest, surfError, testOptions, uiRequest } from './api-test-helpers.ts';

// Synthetic series in the shape marketPrice() returns: ms times, ascending, USD.
const SERIES = {
  symbol: 'BTC',
  points: [
    { time: NOW - 30 * 86_400_000, price: 80_000 },
    { time: NOW - 86_400_000, price: 95_000 },
    { time: NOW, price: 100_000 },
  ],
};

test('GET /api/price returns the series, latest price and 30-day change', async () => {
  let calls = 0;
  const api = createPriceApi(async () => {
    calls += 1;
    return SERIES;
  }, testOptions());
  const result = await api.handle(uiRequest('/api/price', PRICE_REQUEST_TAG));
  assert.equal(result.status, 200);
  assert.ok(result.body.ok);
  assert.deepEqual(result.body.data, {
    symbol: 'BTC',
    days: 30,
    points: SERIES.points,
    latestPrice: 100_000,
    latestTime: NOW,
    changePct: 25,
  });
  await api.handle(cliRequest('/api/price'));
  assert.equal(calls, 1, 'second request is served from cache');
});

test('a single point has no change; an empty series is NO_DATA, never a placeholder', async () => {
  const one = createPriceApi(async () => ({ symbol: 'BTC', points: [{ time: NOW, price: 1 }] }), testOptions());
  const single = await one.handle(cliRequest('/api/price'));
  assert.ok(single.body.ok);
  assert.equal(single.body.data.changePct, null);

  const empty = createPriceApi(async () => ({ symbol: 'BTC', points: [] }), testOptions());
  const none = await empty.handle(cliRequest('/api/price'));
  assert.equal(none.status, 502);
  assert.equal(none.body.error?.code, 'NO_DATA');
  assert.equal(none.body.data, null);

  const broken = createPriceApi(async () => ({ symbol: 'BTC', points: [{ time: NOW, price: 0 }] }), testOptions());
  assert.equal((await broken.handle(cliRequest('/api/price'))).body.error?.code, 'INVALID_DATA');
});

test('upstream quota errors pass through as safe errors; bad requests never call the SDK', async () => {
  let calls = 0;
  const api = createPriceApi(async () => {
    calls += 1;
    throw surfError(402, 'FREE_QUOTA_EXHAUSTED');
  }, testOptions());
  const quota = await api.handle(cliRequest('/api/price'));
  assert.equal(quota.status, 402);
  assert.equal(quota.body.error?.code, 'FREE_QUOTA_EXHAUSTED');

  assert.equal((await api.handle(cliRequest('/api/price?symbol=ETH'))).status, 400);
  for (const request of Object.values(blockedRequests('/api/price', PRICE_REQUEST_TAG))) {
    assert.equal((await api.handle(request)).status, 403);
  }
  assert.equal(calls, 1);
});
