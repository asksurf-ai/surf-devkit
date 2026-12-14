import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { inspect } from 'node:util';

import { createClient } from '../src/client.js';

// Recognisably fake. Every request in this file goes to an in-process mock fetch.
const FAKE_KEY = 'sk-test-FAKE-0000-not-a-real-key';
// Synthetic response in the shape of GET /gateway/v1/market/price (no real identifiers), hourly points.
const BTC_30D = JSON.parse(await readFile(new URL('./fixtures/market-price-btc-30d.json', import.meta.url), 'utf8'));

function deps({ env = {}, keychain } = {}) {
  const calls = { keychain: 0, readFile: 0 };
  return {
    calls,
    env,
    platform: 'darwin',
    homedir: () => '/home/fake-user',
    readMacKeychain: async () => {
      calls.keychain += 1;
      return keychain;
    },
    readTextFile: async () => {
      calls.readFile += 1;
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    },
  };
}

function mockFetch(respond) {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return respond(url, init, requests.length);
  };
  return { fetch, requests };
}

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

test('marketPrice turns a BTC price response into ascending millisecond points', async () => {
  const { fetch, requests } = mockFetch(() => json(200, BTC_30D));
  const client = createClient({ fetch, authMode: 'anonymous' }, deps());

  const series = await client.marketPrice({ symbol: 'btc', days: 30 });

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://api.asksurf.ai/gateway/v1/market/price?symbol=BTC&time_range=30d');
  assert.equal(requests[0].init.method, 'GET');
  assert.equal(requests[0].init.redirect, 'error');
  assert.equal(requests[0].init.headers.authorization, undefined);

  assert.deepEqual(Object.keys(series), ['symbol', 'points']);
  assert.equal(series.symbol, 'BTC');
  assert.equal(series.points.length, BTC_30D.data.length);
  assert.deepEqual(series.points[0], { time: BTC_30D.data[0].timestamp * 1000, price: BTC_30D.data[0].value });
  for (let i = 0; i < series.points.length; i += 1) {
    const { time, price } = series.points[i];
    assert.ok(Number.isSafeInteger(time));
    assert.ok(Number.isFinite(price) && price > 0);
    if (i > 0) assert.ok(time > series.points[i - 1].time);
  }
  // Millisecond UTC timestamps land in a plausible year, not 1970 or year 58000.
  const year = new Date(series.points.at(-1).time).getUTCFullYear();
  assert.ok(year >= 2025 && year <= 2030);
});

test('marketPrice defaults to 30 days', async () => {
  const { fetch, requests } = mockFetch(() => json(200, { symbol: 'ETH', data: [], meta: { credits_used: 1, cached: false } }));
  await createClient({ fetch, authMode: 'anonymous' }, deps()).marketPrice({ symbol: 'ETH' });
  assert.match(requests[0].url, /time_range=30d$/);
});

test('marketPrice sorts, de-duplicates and drops non-positive prices', async () => {
  const body = {
    symbol: 'SOL',
    data: [
      { timestamp: 300, value: 3 },
      { timestamp: 100, value: 1 },
      { timestamp: 200, value: 0 },
      { timestamp: 100, value: 1 },
      { timestamp: 400, value: -5 },
    ],
    meta: { credits_used: 1, cached: false },
  };
  const { fetch } = mockFetch(() => json(200, body));
  const series = await createClient({ fetch, authMode: 'anonymous' }, deps()).marketPrice({ symbol: 'SOL', days: 7 });
  assert.deepEqual(series, {
    symbol: 'SOL',
    points: [
      { time: 100_000, price: 1 },
      { time: 300_000, price: 3 },
    ],
  });
});

test('marketPrice treats data: null as an empty series', async () => {
  const { fetch } = mockFetch(() => json(200, { symbol: 'NEW', data: null, meta: { credits_used: 1, cached: false } }));
  const series = await createClient({ fetch, authMode: 'anonymous' }, deps()).marketPrice({ symbol: 'NEW' });
  assert.deepEqual(series, { symbol: 'NEW', points: [] });
});

test('marketPrice rejects a malformed point as an invalid response', async () => {
  const { fetch } = mockFetch(() => json(200, { symbol: 'BTC', data: [{ timestamp: '1794625200', value: 1 }] }));
  await assert.rejects(createClient({ fetch, authMode: 'anonymous' }, deps()).marketPrice({ symbol: 'BTC' }), {
    code: 'INVALID_RESPONSE',
    status: 502,
  });
});

test('marketPrice validates input before any request', async () => {
  const { fetch, requests } = mockFetch(() => json(200, {}));
  const client = createClient({ fetch, authMode: 'anonymous' }, deps());
  await assert.rejects(client.marketPrice({ symbol: 'BTC', days: 13 }), { code: 'INVALID_ARGUMENT', status: 400 });
  await assert.rejects(client.marketPrice({ symbol: 'BTC&time_range=max' }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(client.marketPrice({ symbol: '' }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(client.marketPrice(null), { code: 'INVALID_ARGUMENT' });
  assert.equal(requests.length, 0);
});

test('sends the resolved key as a bearer token', async () => {
  const { fetch, requests } = mockFetch(() => json(200, BTC_30D));
  const client = createClient({}, { ...deps({ env: { SURF_API_KEY: FAKE_KEY } }), fetch });
  await client.marketPrice({ symbol: 'BTC' });
  assert.equal(requests[0].init.headers.authorization, `Bearer ${FAKE_KEY}`);
  assert.match(requests[0].init.headers['user-agent'], /^surf-sdk-js\/2\.0\.0$/);
});

test('401 is returned once, redacted, with no retry and no anonymous fallback', async () => {
  const { fetch, requests } = mockFetch(() =>
    json(401, { error: { code: 'UNAUTHORIZED', message: `invalid api key ${FAKE_KEY}` } }),
  );
  const client = createClient({}, { ...deps({ env: { SURF_API_KEY: FAKE_KEY } }), fetch });

  const err = await client.marketPrice({ symbol: 'BTC' }).catch((e) => e);
  assert.equal(err.name, 'SurfError');
  assert.equal(err.status, 401);
  assert.equal(err.code, 'UNAUTHORIZED');
  assert.match(err.message, /API key from env/);
  for (const rendered of [err.message, err.stack, inspect(err), JSON.stringify(err)]) {
    assert.ok(!rendered.includes(FAKE_KEY), 'error output contains the key');
  }
  assert.equal(requests.length, 1);

  await client.marketPrice({ symbol: 'BTC' }).catch(() => {});
  assert.equal(requests.length, 2);
  assert.equal(requests[1].init.headers.authorization, `Bearer ${FAKE_KEY}`);
});

test('402 without a key is reported once and says no key was sent', async () => {
  const { fetch, requests } = mockFetch(() =>
    json(402, { error: { code: 'PAYMENT_REQUIRED', message: 'insufficient credits' } }),
  );
  const client = createClient({ fetch, authMode: 'anonymous' }, deps());
  await assert.rejects(client.marketPrice({ symbol: 'BTC' }), {
    status: 402,
    code: 'PAYMENT_REQUIRED',
    message: /sent without an API key/,
  });
  assert.equal(requests.length, 1);
});

test('429 exposes Retry-After seconds', async () => {
  const { fetch } = mockFetch(() => json(429, { error: { code: 'RATE_LIMITED', message: 'slow down' } }, { 'retry-after': '12' }));
  await assert.rejects(createClient({ fetch, authMode: 'anonymous' }, deps()).marketPrice({ symbol: 'BTC' }), {
    status: 429,
    retryAfterSeconds: 12,
  });
});

test('a non-JSON error page keeps its HTTP status', async () => {
  const { fetch } = mockFetch(() => new Response('<html>bad gateway</html>', { status: 503 }));
  await assert.rejects(createClient({ fetch, authMode: 'anonymous' }, deps()).get('/v1/market/fear-greed'), {
    status: 503,
    code: 'HTTP_503',
  });
});

test('a non-JSON success is an invalid response', async () => {
  const { fetch } = mockFetch(() => new Response('ok', { status: 200 }));
  await assert.rejects(createClient({ fetch, authMode: 'anonymous' }, deps()).get('/v1/market/fear-greed'), {
    code: 'INVALID_RESPONSE',
  });
});

test('a response from another origin is rejected', async () => {
  const { fetch } = mockFetch(() => ({
    ok: true,
    status: 200,
    url: 'https://elsewhere.example/v1/market/price',
    redirected: false,
    type: 'basic',
    headers: new Headers(),
    text: async () => '{}',
  }));
  await assert.rejects(createClient({ fetch, authMode: 'anonymous' }, deps()).get('/v1/market/fear-greed'), {
    code: 'INVALID_RESPONSE',
  });
});

test('network errors are redacted', async () => {
  const fetch = async () => {
    throw new TypeError('fetch failed', { cause: new Error(`socket closed; header Bearer ${FAKE_KEY}`) });
  };
  const err = await createClient({ fetch, apiKey: FAKE_KEY }, deps()).get('/v1/market/fear-greed').catch((e) => e);
  assert.equal(err.code, 'NETWORK_ERROR');
  assert.equal(err.status, 502);
  assert.ok(!err.message.includes(FAKE_KEY));
  assert.equal(err.cause, undefined);
});

test('times out with a TIMEOUT error', async () => {
  // AbortSignal.timeout's timer is unref'd and this fake fetch has no socket, so nothing
  // would keep the event loop alive until the abort fires (Node 22 exits early). The ref'd
  // guard timer keeps it alive and fails the fake fetch outright if the SDK never aborts.
  let guard;
  const fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      guard = setTimeout(() => reject(new Error('SDK did not abort the request within 2 s')), 2000);
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    });
  try {
    await assert.rejects(
      createClient({ fetch, authMode: 'anonymous', timeoutMs: 20 }, deps()).get('/v1/market/fear-greed'),
      { code: 'TIMEOUT', status: 504 },
    );
  } finally {
    clearTimeout(guard);
  }
});

test('a caller abort rethrows the caller reason', async () => {
  let fetchCalls = 0;
  const fetch = async () => {
    fetchCalls += 1;
    return json(200, {});
  };
  const controller = new AbortController();
  const reason = new Error('user navigated away');
  const pending = createClient({ fetch, authMode: 'anonymous' }, deps()).get('/v1/market/fear-greed', {}, {
    signal: controller.signal,
  });
  controller.abort(reason);
  await assert.rejects(pending, reason);
  assert.equal(fetchCalls, 0);
});

test('an abort during the request rethrows the caller reason', async () => {
  const controller = new AbortController();
  const reason = new Error('user navigated away');
  const fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
      controller.abort(reason);
    });
  const pending = createClient({ fetch, authMode: 'anonymous' }, deps()).get('/v1/market/fear-greed', {}, {
    signal: controller.signal,
  });
  await assert.rejects(pending, reason);
});

test('get fills path placeholders and serialises query values', async () => {
  const { fetch, requests } = mockFetch(() => json(200, { data: [], meta: { credits_used: 1, cached: false } }));
  const client = createClient({ fetch, authMode: 'anonymous' }, deps());
  await client.get('/v1/prediction-market/polymarket/price-ohlcv/{condition_id}', {
    condition_id: '0xabc123',
    interval: '1h',
    limit: 10,
    active_only: true,
    skipped: undefined,
  });
  await client.get('/v1/wallet/labels/batch', { addresses: ['0x1', '0x2'] });
  assert.equal(
    requests[0].url,
    'https://api.asksurf.ai/gateway/v1/prediction-market/polymarket/price-ohlcv/0xabc123?interval=1h&limit=10&active_only=true',
  );
  assert.equal(requests[1].url, 'https://api.asksurf.ai/gateway/v1/wallet/labels/batch?addresses=0x1%2C0x2');
});

test('get only accepts listed data paths and safe parameters', async () => {
  const { fetch, requests } = mockFetch(() => json(200, {}));
  const client = createClient({ fetch, apiKey: FAKE_KEY }, deps());
  const rejected = [
    ['/v1/web/fetch', { url: 'https://attacker.example' }],
    ['https://attacker.example/v1/market/price', {}],
    ['//attacker.example/v1/market/price', {}],
    ['/v1/market/../me/credits', {}],
    ['/v1/market/price?x=1', {}],
    ['/v1/prediction-market/polymarket/price-ohlcv/{condition_id}', { condition_id: '../../me/credits' }],
    ['/v1/prediction-market/polymarket/price-ohlcv/{condition_id}', { condition_id: '..' }],
    ['/v1/prediction-market/polymarket/price-ohlcv/{condition_id}', {}],
    ['/v1/market/price', { 'symbol&x': 'BTC' }],
    ['/v1/market/price', { symbol: { toString: () => 'BTC' } }],
    ['/v1/market/price', { symbol: Number.NaN }],
    ['/v1/market/price', 'symbol=BTC'],
  ];
  for (const [path, params] of rejected) {
    await assert.rejects(client.get(path, params), { code: 'INVALID_ARGUMENT', status: 400 }, `${path} ${JSON.stringify(params)}`);
  }
  assert.equal(requests.length, 0);
});

test('construction has no side effects and the client exposes no key', async () => {
  const d = deps({ env: { SURF_API_KEY: FAKE_KEY } });
  let fetchCalls = 0;
  const client = createClient({}, { ...d, fetch: async () => (fetchCalls += 1) });
  assert.equal(fetchCalls, 0);
  assert.equal(d.calls.keychain + d.calls.readFile, 0);
  assert.deepEqual(Object.keys(client).sort(), ['authSource', 'get', 'marketPrice']);
  assert.ok(Object.isFrozen(client));
  assert.equal(await client.authSource(), 'env');
  assert.ok(!inspect(client, { showHidden: true, depth: 5 }).includes(FAKE_KEY));
});

test('credential lookup runs once per client after it succeeds', async () => {
  const d = deps({ keychain: `go-keyring-base64:${Buffer.from(FAKE_KEY).toString('base64')}` });
  const { fetch } = mockFetch(() => json(200, { data: [], meta: { credits_used: 1, cached: false } }));
  const client = createClient({}, { ...d, fetch });
  await client.get('/v1/market/fear-greed');
  await client.get('/v1/market/fear-greed');
  assert.equal(await client.authSource(), 'cli-keychain');
  assert.equal(d.calls.keychain, 1);
});

test('a failed credential lookup is retried on the next call', async () => {
  let attempts = 0;
  const d = deps();
  d.readMacKeychain = async () => {
    attempts += 1;
    if (attempts === 1) throw Object.assign(new Error('locked'), { code: 'CREDENTIAL_ERROR', status: 500 });
    return undefined;
  };
  const client = createClient({}, { ...d, fetch: async () => json(200, {}) });
  await assert.rejects(client.authSource(), { code: 'CREDENTIAL_ERROR' });
  assert.equal(await client.authSource(), 'anonymous');
});

test('baseUrl accepts only the public API host or loopback', () => {
  const ok = ['https://api.asksurf.ai/gateway', 'https://api.asksurf.ai/gateway/', 'http://127.0.0.1:4010/gateway', 'http://localhost:8080'];
  for (const baseUrl of ok) createClient({ baseUrl }, deps());

  const bad = [
    'http://api.asksurf.ai/gateway',
    'https://api.asksurf.ai:8443/gateway',
    'https://api.asksurf.ai.attacker.example/gateway',
    'https://attacker.example/gateway',
    'https://user:pass@api.asksurf.ai/gateway',
    'https://api.asksurf.ai/gateway?x=1',
    'file:///etc/passwd',
    'not a url',
    42,
  ];
  for (const baseUrl of bad) {
    assert.throws(() => createClient({ baseUrl }, deps()), { code: 'CONFIG_ERROR', status: 500 }, String(baseUrl));
  }
});

test('rejects invalid options at construction', () => {
  assert.throws(() => createClient({ timeoutMs: 0 }, deps()), { code: 'CONFIG_ERROR' });
  assert.throws(() => createClient({ timeoutMs: 1.5 }, deps()), { code: 'CONFIG_ERROR' });
  assert.throws(() => createClient({ fetch: 'fetch' }, deps()), { code: 'CONFIG_ERROR' });
  assert.throws(() => createClient({ authMode: true }, deps()), { code: 'CONFIG_ERROR' });
  assert.throws(() => createClient(null, deps()), { code: 'CONFIG_ERROR' });
});

test('a config conflict surfaces as a SurfError on the request, before any network call', async () => {
  const { fetch, requests } = mockFetch(() => json(200, {}));
  const client = createClient({ fetch, authMode: 'anonymous' }, deps({ env: { SURF_API_KEY: FAKE_KEY } }));
  await assert.rejects(client.marketPrice({ symbol: 'BTC' }), { name: 'SurfError', status: 500, code: 'CONFIG_ERROR' });
  assert.equal(requests.length, 0);
});

test('a caller-supplied fetch never receives machine credentials', async () => {
  const keychainKey = `go-keyring-base64:${Buffer.from(FAKE_KEY).toString('base64')}`;
  const d = deps({ env: { SURF_API_KEY: FAKE_KEY }, keychain: keychainKey });
  const { fetch, requests } = mockFetch(() => json(200, BTC_30D));
  const client = createClient({ fetch }, d);
  await client.marketPrice({ symbol: 'BTC' });
  assert.equal(requests[0].init.headers.authorization, undefined);
  assert.equal(await client.authSource(), 'anonymous');
  assert.equal(d.calls.keychain + d.calls.readFile, 0, 'CLI credential stores must not be read');
});

test('a caller-supplied fetch still sends an explicit apiKey', async () => {
  const { fetch, requests } = mockFetch(() => json(200, BTC_30D));
  await createClient({ fetch, apiKey: FAKE_KEY }, deps()).marketPrice({ symbol: 'BTC' });
  assert.equal(requests[0].init.headers.authorization, `Bearer ${FAKE_KEY}`);
});

test('a loopback baseUrl never receives machine credentials, even with the default transport', async () => {
  const d = deps({ env: { SURF_API_KEY: FAKE_KEY }, keychain: FAKE_KEY });
  const { fetch, requests } = mockFetch(() => json(200, BTC_30D));
  const client = createClient({ baseUrl: 'http://127.0.0.1:4010/gateway' }, { ...d, fetch });
  await client.marketPrice({ symbol: 'BTC' });
  assert.equal(requests[0].url, 'http://127.0.0.1:4010/gateway/v1/market/price?symbol=BTC&time_range=30d');
  assert.equal(requests[0].init.headers.authorization, undefined);
  assert.equal(d.calls.keychain + d.calls.readFile, 0);
});

test('an explicit public baseUrl keeps the normal credential order', async () => {
  const { fetch, requests } = mockFetch(() => json(200, BTC_30D));
  const client = createClient({ baseUrl: 'https://api.asksurf.ai/gateway' }, { ...deps({ env: { SURF_API_KEY: FAKE_KEY } }), fetch });
  await client.marketPrice({ symbol: 'BTC' });
  assert.equal(requests[0].init.headers.authorization, `Bearer ${FAKE_KEY}`);
});

// --- Review regressions -----------------------------------------------------

function countingEnv(key = FAKE_KEY) {
  const reads = { count: 0 };
  const env = {};
  Object.defineProperty(env, 'SURF_API_KEY', {
    enumerable: true,
    get() {
      reads.count += 1;
      return key;
    },
  });
  return { env, reads };
}

test('a caller-supplied fetch does not even read the SURF_API_KEY value', async () => {
  const { env, reads } = countingEnv();
  const d = deps({ env, keychain: FAKE_KEY });
  const { fetch, requests } = mockFetch(() => json(200, BTC_30D));
  await createClient({ fetch }, d).marketPrice({ symbol: 'BTC' });
  assert.equal(requests[0].init.headers.authorization, undefined);
  assert.equal(reads.count, 0);
  assert.equal(d.calls.keychain + d.calls.readFile, 0);
});

test('a loopback baseUrl does not even read the SURF_API_KEY value', async () => {
  const { env, reads } = countingEnv();
  const d = deps({ env, keychain: FAKE_KEY });
  const { fetch, requests } = mockFetch(() => json(200, BTC_30D));
  await createClient({ baseUrl: 'http://127.0.0.1:4010/gateway' }, { ...d, fetch }).marketPrice({ symbol: 'BTC' });
  assert.equal(requests[0].init.headers.authorization, undefined);
  assert.equal(reads.count, 0);
  assert.equal(d.calls.keychain + d.calls.readFile, 0);
});

function assertNoLeak(err, secrets) {
  const rendered = [err.code, err.message, err.stack, String(err), inspect(err, { showHidden: true, depth: 5 }), JSON.stringify(err)];
  for (const text of rendered) {
    for (const secret of secrets) assert.ok(!String(text).includes(secret), `leaked ${secret} in ${text}`);
  }
}

test('an upstream error code that carries the key is replaced', async () => {
  const { fetch } = mockFetch(() => json(401, { error: { code: FAKE_KEY, message: 'bad key' } }));
  const err = await createClient({ fetch, apiKey: FAKE_KEY }, deps()).get('/v1/market/fear-greed').catch((e) => e);
  assert.equal(err.status, 401);
  assert.equal(err.code, 'HTTP_401');
  assertNoLeak(err, [FAKE_KEY]);
});

test('an upstream error code is limited to a short upper-case identifier', async () => {
  const cases = [
    `UNAUTHORIZED\nBearer ${FAKE_KEY}`,
    'A'.repeat(65),
    'lower_case',
    'HAS SPACE',
    '',
    42,
    { nested: FAKE_KEY },
  ];
  for (const code of cases) {
    const { fetch } = mockFetch(() => json(400, { error: { code, message: 'x' } }));
    const err = await createClient({ fetch, apiKey: FAKE_KEY }, deps()).get('/v1/market/fear-greed').catch((e) => e);
    assert.equal(err.code, 'HTTP_400', JSON.stringify(code));
    assertNoLeak(err, [FAKE_KEY]);
  }
  const { fetch } = mockFetch(() => json(422, { error: { code: 'INVALID_REQUEST', message: 'x' } }));
  const err = await createClient({ fetch, authMode: 'anonymous' }, deps()).get('/v1/market/fear-greed').catch((e) => e);
  assert.equal(err.code, 'INVALID_REQUEST');
});

test('an upstream message is stripped of control characters, other keys and bearer tokens', async () => {
  const otherKey = 'sk-live-FAKE-9999-someone-elses-key';
  const message = `line one\r\nX-Fake-Header: ${FAKE_KEY}\u0000 token=Bearer abc.def ${otherKey} ${'y'.repeat(500)}`;
  const { fetch } = mockFetch(() => json(403, { error: { code: 'FORBIDDEN', message } }));
  const err = await createClient({ fetch, apiKey: FAKE_KEY }, deps()).get('/v1/market/fear-greed').catch((e) => e);
  assert.equal(err.code, 'FORBIDDEN');
  assert.ok(!/[\u0000-\u001f\u007f]/.test(err.message), 'control characters left in message');
  assert.ok(err.message.length <= 301);
  assertNoLeak(err, [FAKE_KEY, otherKey, 'abc.def']);
});

test('marketPrice refuses a response for a different symbol', async () => {
  const wrongBody = { ...BTC_30D, symbol: 'ETH' };
  const { fetch } = mockFetch(() => json(200, wrongBody));
  await assert.rejects(createClient({ fetch, authMode: 'anonymous' }, deps()).marketPrice({ symbol: 'BTC' }), {
    code: 'INVALID_RESPONSE',
    status: 502,
  });
});

test('marketPrice refuses points tagged with a different symbol', async () => {
  const body = {
    symbol: 'BTC',
    data: [
      { symbol: 'BTC', metric: 'price', timestamp: 100, value: 1 },
      { symbol: 'ETH', metric: 'price', timestamp: 200, value: 2 },
    ],
    meta: { credits_used: 1, cached: false },
  };
  const { fetch } = mockFetch(() => json(200, body));
  await assert.rejects(createClient({ fetch, authMode: 'anonymous' }, deps()).marketPrice({ symbol: 'BTC' }), {
    code: 'INVALID_RESPONSE',
  });
});

test('marketPrice refuses a response that does not say which symbol it is', async () => {
  const { fetch } = mockFetch(() => json(200, { data: [{ timestamp: 100, value: 1 }], meta: { credits_used: 1, cached: false } }));
  await assert.rejects(createClient({ fetch, authMode: 'anonymous' }, deps()).marketPrice({ symbol: 'BTC' }), {
    code: 'INVALID_RESPONSE',
  });
});

test('marketPrice accepts the requested symbol in another case and returns it upper-cased', async () => {
  const body = { symbol: 'btc', data: [{ symbol: 'Btc', timestamp: 100, value: 1 }], meta: { credits_used: 1, cached: false } };
  const { fetch } = mockFetch(() => json(200, body));
  const series = await createClient({ fetch, authMode: 'anonymous' }, deps()).marketPrice({ symbol: 'btc' });
  assert.deepEqual(series, { symbol: 'BTC', points: [{ time: 100_000, price: 1 }] });
});

test('an upstream error code equal to an upper-case key is replaced', async () => {
  // Matches the code format on purpose, so only the key check can catch it.
  const upperFakeKey = 'FAKE_TEST_KEY_0000_NOT_REAL';
  const { fetch } = mockFetch(() => json(401, { error: { code: upperFakeKey, message: 'bad key' } }));
  const err = await createClient({ fetch, apiKey: upperFakeKey }, deps()).get('/v1/market/fear-greed').catch((e) => e);
  assert.equal(err.code, 'HTTP_401');
  assertNoLeak(err, [upperFakeKey]);
});
