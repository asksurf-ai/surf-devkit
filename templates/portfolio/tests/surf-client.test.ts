import assert from 'node:assert/strict';
import test from 'node:test';
import { PORTFOLIO_REQUEST_TAG } from '../src/lib/portfolio-types.ts';
import { WALLET_DETAIL_TIMEOUT_MS } from '../src/lib/server/portfolio-service.ts';
import { portfolioApi } from '../src/lib/server/surf-client.ts';
import { envelope, uiRequest } from './api-test-helpers.ts';

// The real route and the real SDK, offline: fetch answers locally, and
// AbortSignal.timeout (which the SDK calls once per request with its timeout)
// is wrapped to record the timeout each request was sent with.
test('the SDK client sends wallet detail with the long timeout and net worth with the default', async (t) => {
  const SDK_DEFAULT_TIMEOUT_MS = 15_000;
  const timeoutByPath = new Map<string, number>();
  let pendingTimeout: number | null = null;

  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    pendingTimeout = ms;
    return realTimeout(ms);
  });
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const path = url.pathname.replace(/^\/gateway/, '');
    if (pendingTimeout !== null) timeoutByPath.set(path, pendingTimeout);
    pendingTimeout = null;
    const body =
      path === '/v1/wallet/detail'
        ? envelope({ evm_balance: { total_usd: 1 }, evm_tokens: [], active_chains: [] })
        : envelope([]);
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  // A key from the environment, so the SDK neither reads the CLI keychain nor runs anonymous.
  process.env.SURF_API_KEY = ['sk', 'FAKE', 'x'.repeat(30)].join('-');
  delete process.env.SURF_AUTH_MODE;

  const result = await portfolioApi.handle(
    uiRequest('/api/portfolio?address=0x00000000000000000000000000000000000000ab', PORTFOLIO_REQUEST_TAG),
  );
  assert.ok(result.body.ok, JSON.stringify(result.body.error));
  assert.equal(timeoutByPath.get('/v1/wallet/detail'), WALLET_DETAIL_TIMEOUT_MS);
  assert.equal(timeoutByPath.get('/v1/wallet/net-worth'), SDK_DEFAULT_TIMEOUT_MS);
});
