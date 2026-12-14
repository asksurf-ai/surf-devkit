import assert from 'node:assert/strict';
import test from 'node:test';
import { SOCIAL_REQUEST_TAG } from '../src/lib/social-types.ts';
import { KOL_LIMIT, TRENDING_LIMIT, createSocialApi } from '../src/lib/server/social-service.ts';
import { NOW_S, blockedRequests, cliRequest, envelope, fakeSurf, surfError, testOptions, uiRequest } from './api-test-helpers.ts';

// Synthetic /v1/heatscore/projects, /v1/smart-money/kol/ranking and /v1/market/fear-greed bodies.
const HEAT = envelope([
  {
    rank: 1,
    name: 'Alpha',
    symbol: 'ALP',
    logo: 'https://images.example/a.png',
    score: 87.5,
    heat_score: 80,
    driver: 'social',
    core_state: { state: 'breakout' },
    ai_summary: { zh: '中文', en: 'English summary' },
    price: 3,
    price_change_percent: { '24h': 4.2 },
    heat_dimensions: { social: 0.9, flow: 0.1 },
    updated_at: NOW_S,
  },
  { rank: 2, heat_score: 10, core_state: {}, heat_dimensions: {}, price_change_percent: {} },
]);

const KOLS = envelope([
  {
    rank: 2,
    handle: 'second',
    name: 'Second',
    followers_count: 10,
    smart_followers_count: 1,
    verified: false,
    is_smart: true,
    is_bigv: false,
    on_composite_board: true,
    flags: [],
    risks: ['bot_suspect'],
    suspected_bot_markets: [],
    avatar: 'https://images.example/k.png',
  },
  {
    rank: 1,
    handle: 'first',
    name: 'First',
    followers_count: 1000,
    smart_followers_count: 50,
    verified: true,
    is_smart: true,
    is_bigv: true,
    scores: { composite: 0.8, smart: 0.7, influence: 0.9 },
    pnl_90d_usd: -1200,
    flags: [],
    risks: [],
  },
  { rank: 3, name: 'No handle', followers_count: 1, smart_followers_count: 0 },
]);

// Upstream returns newest first.
const FEAR_GREED = envelope([
  { timestamp: NOW_S, value: 72, classification: 'Greed', price: 100_000 },
  { timestamp: NOW_S - 86_400, value: 40, classification: 'Fear', price: 95_000 },
  { timestamp: NOW_S - 172_800, value: 101, classification: 'Broken' },
]);

const OK = { '/v1/heatscore/projects': () => HEAT, '/v1/smart-money/kol/ranking': () => KOLS, '/v1/market/fear-greed': () => FEAR_GREED };

test('loads trending, KOLs and sentiment with fixed parameters', async () => {
  const surf = fakeSurf(OK);
  const result = await createSocialApi(surf.client, testOptions()).handle(uiRequest('/api/social?range=7d', SOCIAL_REQUEST_TAG));
  assert.deepEqual(surf.calls, [
    { path: '/v1/heatscore/projects', params: { time_range: '7d', limit: TRENDING_LIMIT, offset: 0 } },
    { path: '/v1/smart-money/kol/ranking', params: { type: 'composite', limit: KOL_LIMIT, offset: 0 } },
    { path: '/v1/market/fear-greed', params: { from: '2026-11-14' } },
  ]);
  assert.ok(result.body.ok);
  const { range, trending, kols, sentiment } = result.body.data;
  assert.equal(range, '7d');

  assert.ok(trending.status === 'ok');
  assert.equal(trending.value.length, 1, 'a row with neither name nor symbol is dropped');
  assert.deepEqual(
    [trending.value[0]?.heatScore, trending.value[0]?.summary, trending.value[0]?.priceChange7dPct, trending.value[0]?.updatedAt],
    [87.5, 'English summary', null, NOW_S * 1000],
  );

  assert.ok(kols.status === 'ok');
  assert.deepEqual(kols.value.map((k) => k.handle), ['first', 'second']);
  assert.equal(kols.value[1]?.compositeScore, null);
  assert.equal(kols.value[0]?.pnl90dUsd, -1200);

  assert.ok(sentiment.status === 'ok');
  assert.deepEqual(sentiment.value.latest, { time: NOW_S * 1000, value: 72, classification: 'Greed', btcPriceUsd: 100_000 });
  assert.deepEqual(sentiment.value.history.map((p) => p.value), [40, 72], 'ascending, out-of-range value dropped');
  assert.ok(!JSON.stringify(result.body).includes('images.example'));
});

test('sections fail independently; no fear-greed data is NO_DATA for that section only', async () => {
  const surf = fakeSurf({
    ...OK,
    '/v1/smart-money/kol/ranking': () => {
      throw surfError(503);
    },
    '/v1/market/fear-greed': () => envelope([]),
  });
  const result = await createSocialApi(surf.client, testOptions()).handle(cliRequest('/api/social?range=24h'));
  assert.equal(result.status, 200);
  assert.ok(result.body.ok);
  assert.equal(result.body.data.trending.status, 'ok');
  assert.equal(result.body.data.kols.error?.code, 'UPSTREAM_UNAVAILABLE');
  assert.equal(result.body.data.sentiment.error?.code, 'NO_DATA');
});

test('all sections failing, or any quota error, fails the response', async () => {
  const down = () => {
    throw surfError(503);
  };
  const all = fakeSurf({ '/v1/heatscore/projects': down, '/v1/smart-money/kol/ranking': down, '/v1/market/fear-greed': down });
  const failed = await createSocialApi(all.client, testOptions()).handle(cliRequest('/api/social?range=24h'));
  assert.equal(failed.status, 502);
  assert.equal(failed.body.data, null);

  const quota = fakeSurf({
    ...OK,
    '/v1/heatscore/projects': () => {
      throw surfError(402, 'FREE_QUOTA_EXHAUSTED');
    },
  });
  const stopped = await createSocialApi(quota.client, testOptions()).handle(cliRequest('/api/social?range=24h'));
  assert.equal(stopped.status, 402);
  assert.equal(stopped.body.error?.code, 'FREE_QUOTA_EXHAUSTED');
});

test('range is required and whitelisted; cross-site calls are refused', async () => {
  const surf = fakeSurf(OK);
  const api = createSocialApi(surf.client, testOptions());
  for (const query of ['/api/social', '/api/social?range=30d', '/api/social?range=24H', '/api/social?range=24h&limit=100']) {
    assert.equal((await api.handle(cliRequest(query))).status, 400, query);
  }
  for (const request of Object.values(blockedRequests('/api/social?range=24h', SOCIAL_REQUEST_TAG))) {
    assert.equal((await api.handle(request)).status, 403);
  }
  assert.equal(surf.calls.length, 0);
});
