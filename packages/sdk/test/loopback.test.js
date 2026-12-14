import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { createClient } from '../src/client.js';

// Real fetch against throwaway servers on 127.0.0.1; nothing leaves the machine.
const FAKE_KEY = 'sk-test-FAKE-0000-not-a-real-key';

const noCredentialDeps = {
  env: {},
  platform: 'linux',
  homedir: () => '/home/fake-user',
  readMacKeychain: async () => assert.fail('keychain must not be read'),
  readTextFile: async () => assert.fail('config must not be read'),
};

let api;
let other;
const seen = { api: [], other: [] };

async function listen(name, handler) {
  const server = createServer((req, res) => {
    seen[name].push({ url: req.url, authorization: req.headers.authorization });
    handler(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

before(async () => {
  other = await listen('other', (req, res) => res.end('{}'));
  api = await listen('api', (req, res) => {
    if (req.url.startsWith('/gateway/v1/market/fear-greed')) {
      res.writeHead(302, { location: `${other.origin}/steal` });
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ symbol: 'BTC', data: [{ timestamp: 1794625200, value: 67621.5 }], meta: { credits_used: 1, cached: false } }));
  });
});

after(() => {
  api.server.close();
  other.server.close();
});

test('real fetch: the key reaches the API server as a bearer token', async () => {
  const client = createClient({ baseUrl: `${api.origin}/gateway`, apiKey: FAKE_KEY }, noCredentialDeps);
  const series = await client.marketPrice({ symbol: 'BTC' });
  assert.deepEqual(series, { symbol: 'BTC', points: [{ time: 1794625200000, price: 67621.5 }] });
  const last = seen.api.at(-1);
  assert.equal(last.url, '/gateway/v1/market/price?symbol=BTC&time_range=30d');
  assert.equal(last.authorization, `Bearer ${FAKE_KEY}`);
});

test('real fetch: a redirect is refused and the other server never sees the key', async () => {
  const client = createClient({ baseUrl: `${api.origin}/gateway`, apiKey: FAKE_KEY }, noCredentialDeps);
  const err = await client.get('/v1/market/fear-greed').catch((e) => e);
  assert.equal(err.name, 'SurfError');
  assert.equal(err.code, 'NETWORK_ERROR');
  assert.ok(!err.message.includes(FAKE_KEY));
  assert.equal(seen.other.length, 0);
});

test('real fetch: a loopback server gets no key from the environment or the CLI store', async () => {
  const machineDeps = {
    ...noCredentialDeps,
    env: { SURF_API_KEY: FAKE_KEY },
    platform: 'darwin',
    readMacKeychain: async () => assert.fail('keychain must not be read for a loopback baseUrl'),
  };
  const client = createClient({ baseUrl: `${api.origin}/gateway` }, machineDeps);
  await client.marketPrice({ symbol: 'BTC' });
  assert.equal(seen.api.at(-1).authorization, undefined);
  assert.equal(await client.authSource(), 'anonymous');
});
