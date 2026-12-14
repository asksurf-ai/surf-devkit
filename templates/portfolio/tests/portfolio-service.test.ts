import assert from 'node:assert/strict';
import test from 'node:test';
import { PORTFOLIO_REQUEST_TAG } from '../src/lib/portfolio-types.ts';
import { MAX_TOKENS, MAX_TOKENS_ALL, createPortfolioApi, parseNetWorth, parseWalletDetail } from '../src/lib/server/portfolio-service.ts';
import {
  NOW,
  NOW_S,
  blockedRequests,
  cliRequest,
  deferred,
  envelope,
  fakeSurf,
  surfError,
  testOptions,
  uiRequest,
} from './api-test-helpers.ts';

const ADDRESS = '0x00000000000000000000000000000000000000aA';
const LOWER = ADDRESS.toLowerCase();

// Synthetic /v1/wallet/detail and /v1/wallet/net-worth bodies.
function token(symbol: string, usdValue: number, extra: Record<string, unknown> = {}) {
  return {
    symbol,
    name: `${symbol} Token`,
    chain: 'ethereum',
    token_address: `0x${symbol.toLowerCase().padEnd(40, '0')}`,
    balance: '1.5',
    price: usdValue / 1.5,
    usd_value: usdValue,
    is_verified: true,
    logo_url: 'https://images.example/t.png',
    ...extra,
  };
}

const DETAIL = envelope({
  active_chains: [
    { chain: 'base', usd_value: 25 },
    { chain: 'ethereum', usd_value: 75 },
    { chain: 'polygon', usd_value: 0 },
  ],
  evm_balance: { address: LOWER, total_usd: 100 },
  evm_tokens: [token('SMALL', 5), token('BIG', 90, { is_verified: false }), token('BAD', Number.NaN)],
  labels: { address: LOWER, entity_name: 'Example Fund', entity_type: 'fund', labels: [{ label: 'whale' }, {}] },
});

/** Samples ending at NOW, `stepS` seconds apart. */
function netWorth(values: number[], stepS = 3600) {
  return envelope(values.map((v, i) => ({ timestamp: NOW_S - (values.length - 1 - i) * stepS, usd_value: v })));
}

/** 25 hourly samples: the first is exactly 24 h before the last. */
const DAY_HOURLY = Array.from({ length: 25 }, (_, i) => (i === 0 ? 80 : 90 + i * (10 / 24)));

function api(responders: Parameters<typeof fakeSurf>[0], env: Record<string, string | undefined> = { SURF_API_KEY: 'x' }) {
  const surf = fakeSurf(responders);
  return { surf, api: createPortfolioApi(surf.client, testOptions({ env })) };
}

test('fetches detail and 24h net worth for a lower-cased EVM address', async () => {
  const { surf, api: route } = api({ '/v1/wallet/detail': () => DETAIL, '/v1/wallet/net-worth': () => netWorth(DAY_HOURLY) });
  const result = await route.handle(uiRequest(`/api/portfolio?address=${ADDRESS}`, PORTFOLIO_REQUEST_TAG));
  assert.deepEqual(surf.calls, [
    { path: '/v1/wallet/detail', params: { address: LOWER, fields: 'balance,tokens,labels' } },
    { path: '/v1/wallet/net-worth', params: { address: LOWER } },
  ]);
  assert.ok(result.body.ok);
  assert.equal(result.body.authModeHint, 'api-key');
  const { address, holdings, netWorth: nw } = result.body.data;
  assert.equal(address, LOWER);
  assert.ok(holdings.status === 'ok' && nw.status === 'ok');
  assert.equal(holdings.value.totalUsd, 100);
  assert.deepEqual(holdings.value.chains, [
    { chain: 'ethereum', usdValue: 75 },
    { chain: 'base', usdValue: 25 },
  ]);
  assert.deepEqual(holdings.value.tokens?.map((t) => [t.symbol, t.isVerified]), [
    ['BIG', false],
    ['SMALL', true],
  ]);
  assert.deepEqual(holdings.value.labels, { entityName: 'Example Fund', entityType: 'fund', labels: ['whale'] });
  assert.deepEqual(
    { start: nw.value.startUsd, end: nw.value.endUsd, change: nw.value.changeUsd, pct: nw.value.changePct },
    { start: 80, end: 100, change: 20, pct: 25 },
  );
  assert.equal(nw.value.baselineTime, NOW - 86_400_000);
  assert.equal(nw.value.latestTime, NOW);
  assert.equal(nw.value.points.length, 25);
  assert.ok(!JSON.stringify(result.body).includes('images.example'));
});

test('only the wallet-detail call gets the long timeout; net worth keeps the SDK default', async () => {
  // /v1/wallet/detail took up to ~60 s for a wallet with ~2,400 tokens; the SDK default is 15 s.
  const SLOWEST_MEASURED_MS = 60_000;
  const surf = fakeSurf({ '/v1/wallet/detail': () => DETAIL, '/v1/wallet/net-worth': () => netWorth(DAY_HOURLY) });
  const timeoutByPath = new Map<string, number | undefined>();
  const route = createPortfolioApi(
    ({ timeoutMs }) => ({
      get(path, params) {
        timeoutByPath.set(path, timeoutMs);
        return surf.client().get(path, params);
      },
    }),
    testOptions({ env: { SURF_API_KEY: 'x' } }),
  );
  const result = await route.handle(uiRequest(`/api/portfolio?address=${ADDRESS}`, PORTFOLIO_REQUEST_TAG));
  assert.ok(result.body.ok);

  const detailTimeout = timeoutByPath.get('/v1/wallet/detail');
  assert.ok(detailTimeout !== undefined && detailTimeout > SLOWEST_MEASURED_MS, `detail timeout ${detailTimeout}`);
  assert.ok(detailTimeout <= 120_000, 'the SDK rejects timeouts above 120000 ms');
  assert.ok(timeoutByPath.has('/v1/wallet/net-worth'));
  assert.equal(timeoutByPath.get('/v1/wallet/net-worth'), undefined, 'net worth uses the SDK default');
});

test('caps tokens at 50 and counts the rest with their value; rows=all lists them from the same upstream call', async () => {
  // Values 1..57: the 7 smallest (1..7, total 28) fall outside the 50-row limit.
  const many = Array.from({ length: MAX_TOKENS + 7 }, (_, i) => token(`T${i}`, i + 1));
  const { surf, api: route } = api({
    '/v1/wallet/detail': () => envelope({ evm_balance: { total_usd: 10 }, evm_tokens: many }),
    '/v1/wallet/net-worth': () => netWorth(DAY_HOURLY),
  });

  const capped = await route.handle(uiRequest(`/api/portfolio?address=${ADDRESS}`, PORTFOLIO_REQUEST_TAG));
  assert.ok(capped.body.ok && capped.body.data.holdings.status === 'ok');
  const top = capped.body.data.holdings.value;
  assert.equal(top.tokens?.length, MAX_TOKENS);
  assert.equal(top.tokens?.at(-1)?.usdValue, 8);
  assert.equal(top.tokensOmitted, 7);
  assert.equal(top.tokensOmittedUsd, 1 + 2 + 3 + 4 + 5 + 6 + 7);

  const all = await route.handle(uiRequest(`/api/portfolio?address=${ADDRESS}&rows=all`, PORTFOLIO_REQUEST_TAG));
  assert.ok(all.body.ok && all.body.data.holdings.status === 'ok');
  assert.equal(all.body.data.holdings.value.tokens?.length, MAX_TOKENS + 7);
  assert.equal(all.body.data.holdings.value.tokensOmitted, 0);
  assert.equal(all.body.data.holdings.value.tokensOmittedUsd, 0);
  assert.equal(surf.calls.filter((c) => c.path === '/v1/wallet/detail').length, 1, 'rows=all is served from the cache');

  // Cutting a response never trims the cached entry.
  const again = await route.handle(uiRequest(`/api/portfolio?address=${ADDRESS}&rows=all`, PORTFOLIO_REQUEST_TAG));
  assert.ok(again.body.ok && again.body.data.holdings.status === 'ok');
  assert.equal(again.body.data.holdings.value.tokens?.length, MAX_TOKENS + 7);

  const bad = await route.handle(uiRequest(`/api/portfolio?address=${ADDRESS}&rows=100`, PORTFOLIO_REQUEST_TAG));
  assert.equal(bad.status, 400);
});

test('the parsed list keeps at most MAX_TOKENS_ALL rows and counts what it drops', () => {
  const many = Array.from({ length: MAX_TOKENS_ALL + 2 }, (_, i) => token(`T${i}`, i + 1));
  const parsed = parseWalletDetail(envelope({ evm_tokens: many }));
  assert.ok(parsed.ok);
  assert.equal(parsed.value.tokens?.length, MAX_TOKENS_ALL);
  assert.equal(parsed.value.tokensOmitted, 2);
  assert.equal(parsed.value.tokensOmittedUsd, 3);
});

test('failed parts (reported under their response keys) are null, not empty', () => {
  const upstreamError = (field: string) => ({ field, message: 'upstream request failed' });

  // Tokens and chain list failed; the balance call still carried a chain breakdown.
  const partly = parseWalletDetail(
    envelope({
      evm_balance: { total_usd: 42, chain_balances: [{ chain: 'ethereum', usd_value: 42 }] },
      errors: [upstreamError('active_chains'), upstreamError('evm_tokens')],
    }),
  );
  assert.ok(partly.ok);
  assert.equal(partly.value.totalUsd, 42);
  assert.deepEqual(partly.value.chains, [{ chain: 'ethereum', usdValue: 42 }]);
  assert.equal(partly.value.tokens, null);
  assert.equal(partly.value.tokensOmitted, 0);

  // Balance failed: total unknown, but the token list that loaded is kept.
  const noBalance = parseWalletDetail(
    envelope({ evm_tokens: [token('A', 1)], errors: [upstreamError('evm_balance'), upstreamError('active_chains')] }),
  );
  assert.ok(noBalance.ok);
  assert.equal(noBalance.value.totalUsd, null);
  assert.equal(noBalance.value.chains, null);
  assert.equal(noBalance.value.tokens?.length, 1);

  // Everything failed: an error, never an empty wallet.
  const none = parseWalletDetail(
    envelope({ errors: [upstreamError('active_chains'), upstreamError('evm_balance'), upstreamError('evm_tokens')] }),
  );
  assert.equal(none.ok, false);
  assert.ok(!none.ok && none.error.code === 'UPSTREAM_UNAVAILABLE');
  assert.ok(!JSON.stringify(none).includes('upstream request failed'));
});

test('a genuinely empty wallet is empty lists and a 0 total', () => {
  // The upstream omits empty lists (omitempty) and reports no errors.
  const empty = parseWalletDetail(envelope({ evm_balance: { address: LOWER, total_usd: 0 } }));
  assert.ok(empty.ok);
  assert.deepEqual(
    [empty.value.totalUsd, empty.value.chains, empty.value.tokens, empty.value.labels],
    [0, [], [], null],
  );
});

test('the 24h change uses the sample about 24h before the newest one', () => {
  const change = (body: unknown) => {
    const parsed = parseNetWorth(body);
    assert.ok(parsed.ok);
    const v = parsed.value;
    return { start: v.startUsd, end: v.endUsd, usd: v.changeUsd, pct: v.changePct, base: v.baselineTime };
  };

  // 48 hourly samples: the baseline is the one 24 h back, not the oldest.
  const twoDays = Array.from({ length: 49 }, (_, i) => (i === 24 ? 50 : 100));
  assert.deepEqual(change(netWorth(twoDays)), { start: 50, end: 100, usd: 50, pct: 100, base: NOW - 86_400_000 });

  // 5-minute samples covering 23 h 55 min: the oldest is 5 min off the mark, within tolerance.
  const fiveMin = Array.from({ length: 288 }, (_, i) => (i === 0 ? 200 : 100));
  assert.deepEqual(change(netWorth(fiveMin, 300)), { start: 200, end: 100, usd: -100, pct: -50, base: NOW - 287 * 300_000 });

  // Only 10 minutes of history: no baseline, no change.
  assert.deepEqual(change(netWorth([80, 90, 100], 300)), { start: null, end: 100, usd: null, pct: null, base: null });

  // 23 hours of history is too short as well.
  assert.deepEqual(change(netWorth(Array.from({ length: 24 }, () => 5))).usd, null);

  // A single sample has a value but no change.
  assert.deepEqual(change(netWorth([7])), { start: null, end: 7, usd: null, pct: null, base: null });

  // No samples at all.
  assert.deepEqual(change(envelope(null)), { start: null, end: null, usd: null, pct: null, base: null });

  // A zero baseline gives a dollar change but no percentage.
  assert.deepEqual(change(netWorth([0, ...Array.from({ length: 24 }, () => 10)])).pct, null);
});

test('one failed section degrades only that section', async () => {
  const { api: route } = api({
    '/v1/wallet/detail': () => DETAIL,
    '/v1/wallet/net-worth': () => {
      throw surfError(502, 'NETWORK_ERROR');
    },
  });
  const result = await route.handle(cliRequest(`/api/portfolio?address=${ADDRESS}`));
  assert.equal(result.status, 200);
  assert.ok(result.body.ok);
  assert.equal(result.body.data.holdings.status, 'ok');
  assert.equal(result.body.data.netWorth.error?.code, 'UPSTREAM_UNAVAILABLE');
});

// The timeout turns a regression (joining the gated request) into a failure instead of a hang.
test('switching to anonymous mode refuses cached and in-flight wallet data', { timeout: 5_000 }, async () => {
  const env: Record<string, string | undefined> = { SURF_API_KEY: 'x' };
  const gate = deferred<void>();
  const surf = fakeSurf({
    '/v1/wallet/detail': async () => {
      await gate.promise;
      return DETAIL;
    },
    '/v1/wallet/net-worth': () => netWorth(DAY_HOURLY),
  });
  const route = createPortfolioApi(surf.client, testOptions({ env }));
  const query = `/api/portfolio?address=${ADDRESS}`;

  const pending = route.handle(cliRequest(query));
  env.SURF_AUTH_MODE = 'anonymous';
  delete env.SURF_API_KEY;
  const duringFetch = await route.handle(cliRequest(query));
  assert.equal(duringFetch.status, 401, 'does not join the request started with a key');
  gate.resolve();
  assert.equal((await pending).status, 200);

  const afterFetch = await route.handle(cliRequest(query));
  assert.equal(afterFetch.status, 401, 'does not serve data cached under a key');
  assert.equal(afterFetch.body.data, null);

  delete env.SURF_AUTH_MODE;
  env.SURF_API_KEY = 'x';
  const back = await route.handle(cliRequest(query));
  assert.ok(back.body.ok && back.body.cached);
  assert.equal(surf.calls.length, 2, 'one detail + one net-worth call in total');
});

test('anonymous mode is refused locally; an upstream 401 fails the whole response', async () => {
  const anon = api({}, { SURF_AUTH_MODE: 'anonymous' });
  const refused = await anon.api.handle(cliRequest(`/api/portfolio?address=${ADDRESS}`));
  assert.equal(refused.status, 401);
  assert.equal(refused.body.error?.code, 'UNAUTHORIZED');
  assert.equal(anon.surf.calls.length, 0);

  const deny = () => {
    throw surfError(401, 'UNAUTHORIZED');
  };
  const auto = api({ '/v1/wallet/detail': deny, '/v1/wallet/net-worth': () => netWorth([1]) }, {});
  const result = await auto.api.handle(cliRequest(`/api/portfolio?address=${ADDRESS}`));
  assert.equal(result.status, 401);
  assert.equal(result.body.data, null);
});

test('rejects non-EVM input and cross-site calls before any SDK call', async () => {
  const { surf, api: route } = api({});
  for (const query of [
    '/api/portfolio',
    '/api/portfolio?address=vitalik.eth',
    '/api/portfolio?address=0x123',
    '/api/portfolio?address=So11111111111111111111111111111111111111112',
    `/api/portfolio?address=${ADDRESS}&chain=solana`,
    `/api/portfolio?address=${ADDRESS}&address=${ADDRESS}`,
  ]) {
    assert.equal((await route.handle(cliRequest(query))).status, 400, query);
  }
  for (const request of Object.values(blockedRequests(`/api/portfolio?address=${ADDRESS}`, PORTFOLIO_REQUEST_TAG))) {
    assert.equal((await route.handle(request)).status, 403);
  }
  assert.equal(surf.calls.length, 0);
});
