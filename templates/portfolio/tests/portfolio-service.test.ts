import assert from 'node:assert/strict';
import test from 'node:test';
import { PORTFOLIO_REQUEST_TAG } from '../src/lib/portfolio-types.ts';
import { MAX_TOKENS, createPortfolioApi } from '../src/lib/server/portfolio-service.ts';
import { NOW_S, blockedRequests, cliRequest, envelope, fakeSurf, surfError, testOptions, uiRequest } from './api-test-helpers.ts';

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

function netWorth(values: number[]) {
  return envelope(values.map((v, i) => ({ timestamp: NOW_S - (values.length - 1 - i) * 300, usd_value: v })));
}

function api(responders: Parameters<typeof fakeSurf>[0], env: Record<string, string | undefined> = { SURF_API_KEY: 'x' }) {
  const surf = fakeSurf(responders);
  return { surf, api: createPortfolioApi(surf.client, testOptions({ env })) };
}

test('fetches detail and 24h net worth for a lower-cased EVM address', async () => {
  const { surf, api: route } = api({ '/v1/wallet/detail': () => DETAIL, '/v1/wallet/net-worth': () => netWorth([80, 90, 100]) });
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
  assert.deepEqual(holdings.value.tokens.map((t) => [t.symbol, t.isVerified]), [
    ['BIG', false],
    ['SMALL', true],
  ]);
  assert.deepEqual(holdings.value.labels, { entityName: 'Example Fund', entityType: 'fund', labels: ['whale'] });
  assert.deepEqual(
    { start: nw.value.startUsd, end: nw.value.endUsd, change: nw.value.changeUsd, pct: nw.value.changePct },
    { start: 80, end: 100, change: 20, pct: 25 },
  );
  assert.equal(nw.value.points[0]?.time, (NOW_S - 600) * 1000);
  assert.ok(!JSON.stringify(result.body).includes('images.example'));
});

test('caps tokens at 50 and reports the rest; lists failed sub-resources by name only', async () => {
  const many = Array.from({ length: MAX_TOKENS + 7 }, (_, i) => token(`T${i}`, i + 1));
  const { api: route } = api({
    '/v1/wallet/detail': () =>
      envelope({ evm_tokens: many, errors: [{ field: 'labels', message: 'provider said something internal' }] }),
    '/v1/wallet/net-worth': () => envelope([]),
  });
  const result = await route.handle(cliRequest(`/api/portfolio?address=${ADDRESS}`));
  assert.ok(result.body.ok && result.body.data.holdings.status === 'ok');
  const holdings = result.body.data.holdings.value;
  assert.equal(holdings.tokens.length, MAX_TOKENS);
  assert.equal(holdings.tokensOmitted, 7);
  assert.equal(holdings.totalUsd, null, 'missing balance stays null, not 0');
  assert.deepEqual(holdings.partialFieldErrors, ['labels']);
  assert.ok(!JSON.stringify(result.body).includes('provider said'));
  const nw = result.body.data.netWorth;
  assert.ok(nw.status === 'ok');
  assert.deepEqual([nw.value.points.length, nw.value.startUsd, nw.value.changePct], [0, null, null]);
});

test('a zero starting value gives no percentage change', async () => {
  const { api: route } = api({ '/v1/wallet/detail': () => DETAIL, '/v1/wallet/net-worth': () => netWorth([0, 10]) });
  const result = await route.handle(cliRequest(`/api/portfolio?address=${ADDRESS}`));
  assert.ok(result.body.ok && result.body.data.netWorth.status === 'ok');
  assert.equal(result.body.data.netWorth.value.changeUsd, 10);
  assert.equal(result.body.data.netWorth.value.changePct, null);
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
