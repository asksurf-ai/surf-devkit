import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as sdk from '@surf-ai/sdk';

const FAKE_KEY = 'sk-test-FAKE-0000-not-a-real-key';

test('the package entry exports exactly the public API', () => {
  assert.deepEqual(Object.keys(sdk).sort(), ['SURF_DATA_PATHS', 'SurfError', 'createSurfClient']);
});

test('SURF_DATA_PATHS is frozen, has market price and leaves out the URL fetcher', () => {
  assert.ok(Object.isFrozen(sdk.SURF_DATA_PATHS));
  assert.ok(sdk.SURF_DATA_PATHS.includes('/v1/market/price'));
  assert.ok(!sdk.SURF_DATA_PATHS.includes('/v1/web/fetch'));
  assert.ok(sdk.SURF_DATA_PATHS.every((p) => p.startsWith('/v1/')));
});

// The package entry reads process.env. Clear the two auth variables for one test, so a
// runner that exports SURF_AUTH_MODE=anonymous (as CI does) or a key does not change the
// result; node --test runs each file in its own process, and the values are restored after.
function withoutAuthEnv(t) {
  const saved = {};
  for (const name of ['SURF_AUTH_MODE', 'SURF_API_KEY']) {
    if (Object.hasOwn(process.env, name)) saved[name] = process.env[name];
    delete process.env[name];
  }
  t.after(() => Object.assign(process.env, saved));
}

test('createSurfClient with an explicit key works end to end without touching local stores', async (t) => {
  withoutAuthEnv(t);
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return new Response(JSON.stringify({ symbol: 'ETH', data: [{ timestamp: 1, value: 2 }], meta: {} }), { status: 200 });
  };
  // authMode 'auto' plus an explicit key: the key option wins, so no keychain or file read happens.
  const client = sdk.createSurfClient({ apiKey: FAKE_KEY, authMode: 'auto', fetch });
  assert.equal(await client.authSource(), 'option');
  assert.deepEqual(await client.marketPrice({ symbol: 'eth', days: 1 }), { symbol: 'ETH', points: [{ time: 1000, price: 2 }] });
  assert.equal(requests[0].url, 'https://api.asksurf.ai/gateway/v1/market/price?symbol=ETH&time_range=1d');
});

test('SurfError is the class thrown for bad input', async () => {
  const client = sdk.createSurfClient({ apiKey: FAKE_KEY, authMode: 'auto', fetch: async () => assert.fail('no request') });
  const err = await client.marketPrice({ symbol: 'BTC', days: 2 }).catch((e) => e);
  assert.ok(err instanceof sdk.SurfError);
  assert.equal(err.status, 400);
});
