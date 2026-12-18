import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createClient } from '../src/client.js';

// The Dev Kit label in the User-Agent. Every request goes to an in-process mock fetch.
const PLAIN = 'surf-sdk-js/2.0.0';
const TEMPLATES = ['starter', 'market', 'portfolio', 'research', 'screener', 'social'];
const AGENTS = ['claude-code', 'codex', 'cursor', 'antigravity', 'dsh', 'unknown', 'workbuddy', 'codebuddy', 'trae', 'a'.repeat(32)];
const PRICE = { symbol: 'BTC', data: [{ timestamp: 1, value: 2 }], meta: {} };

const FAKE_KEY = 'sk-test-FAKE-0000-not-a-real-key';

function deps({ env = {}, platform = 'linux', keychain, config } = {}) {
  const calls = { keychain: 0, readFile: 0 };
  return {
    calls,
    env,
    platform,
    homedir: () => '/home/fake-user',
    readMacKeychain: async () => {
      calls.keychain += 1;
      return keychain;
    },
    readTextFile: async () => {
      calls.readFile += 1;
      if (config === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return config;
    },
  };
}

function mockFetch() {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url: String(url), userAgent: init.headers['user-agent'] });
    return new Response(JSON.stringify(PRICE), { status: 200 });
  };
  return { fetch, requests };
}

// One marketPrice and one get call; returns the User-Agent of each request sent.
async function userAgents(options, clientDeps = deps()) {
  const { fetch, requests } = mockFetch();
  const client = createClient({ authMode: 'anonymous', fetch, ...options }, clientDeps);
  await client.marketPrice({ symbol: 'BTC' });
  await client.get('/v1/market/ranking', { limit: 1 });
  return requests.map((r) => r.userAgent);
}

test('the label in the agreed format, for every template and agent', async () => {
  assert.deepEqual(await userAgents({ devkit: { version: '0.1.0', template: 'market', agent: 'claude-code' } }), [
    'surf-sdk-js/2.0.0 surf-devkit/0.1.0 template/market agent/claude-code',
    'surf-sdk-js/2.0.0 surf-devkit/0.1.0 template/market agent/claude-code',
  ]);
  for (const template of TEMPLATES) {
    for (const agent of AGENTS) {
      const [ua] = await userAgents({ devkit: { version: '12.0.345', template, agent } });
      assert.equal(ua, `${PLAIN} surf-devkit/12.0.345 template/${template} agent/${agent}`);
    }
  }
});

test('without the option the User-Agent is the plain SDK one', async () => {
  assert.deepEqual(await userAgents({}), [PLAIN, PLAIN]);
  assert.deepEqual(await userAgents({ devkit: undefined }), [PLAIN, PLAIN]);
});

test('the label adds no request', async () => {
  const devkit = { version: '0.1.0', template: 'social', agent: 'codex' };
  assert.equal((await userAgents({ devkit })).length, (await userAgents({})).length);
  assert.equal((await userAgents({ devkit })).length, 2);
});

test('a version or template outside the fixed values drops the whole label, without failing', async () => {
  const bad = [
    null,
    'surf-devkit/0.1.0',
    [],
    { template: 'market', agent: 'codex' },
    { version: '0.1', template: 'market' },
    { version: '0.1.0.1', template: 'market' },
    { version: '1000.0.0', template: 'market' },
    { version: '0.1.0-beta', template: 'market' },
    { version: ' 0.1.0', template: 'market' },
    { version: '٠.١.٠', template: 'market' },
    { version: 0.1, template: 'market' },
    { version: '0.1.0', template: 'Market' },
    { version: '0.1.0', template: 'market agent/codex' },
    { version: '0.1.0', template: '_shared' },
    { version: '0.1.0', template: '__proto__' },
    { version: '0.1.0', template: 'constructor' },
    { version: '0.1.0', template: ['market'] },
  ];
  for (const devkit of bad) {
    assert.deepEqual(await userAgents({ devkit }), [PLAIN, PLAIN], JSON.stringify(devkit));
  }
});

test('an invalid agent slug is sent as unknown', async () => {
  for (const agent of [undefined, 'Cursor', '-claude', 'x'.repeat(33), 'x_y', 'x\n', '../.agents/skills', 'codex\r\nx-evil: 1', 'sk-test-FAKE', 7]) {
    const [ua] = await userAgents({ devkit: { version: '0.1.0', template: 'starter', agent } });
    assert.equal(ua, `${PLAIN} surf-devkit/0.1.0 template/starter agent/unknown`, String(agent));
  }
});

test('each opt-out variable turns the label off; empty, 0, false, no and off leave it on', async () => {
  const devkit = { version: '0.1.0', template: 'research', agent: 'cursor' };
  const labelled = `${PLAIN} surf-devkit/0.1.0 template/research agent/cursor`;
  for (const name of ['DO_NOT_TRACK', 'SURF_TELEMETRY_DISABLED', 'DISABLE_TELEMETRY']) {
    for (const value of ['1', 'true', 'TRUE', 'yes']) {
      const [ua] = await userAgents({ devkit }, deps({ env: { [name]: value } }));
      assert.equal(ua, PLAIN, `${name}=${value}`);
    }
    for (const value of ['', '0', 'false', ' FALSE ', 'no', 'off']) {
      const [ua] = await userAgents({ devkit }, deps({ env: { [name]: value } }));
      assert.equal(ua, labelled, `${name}=${JSON.stringify(value)}`);
    }
  }
});

test('the opt-out is read per request, so it applies without a new client', async () => {
  const env = {};
  const { fetch, requests } = mockFetch();
  const client = createClient({ authMode: 'anonymous', fetch, devkit: { version: '0.1.0', template: 'market', agent: 'codex' } }, deps({ env }));
  await client.marketPrice({ symbol: 'BTC' });
  env.DO_NOT_TRACK = '1';
  await client.marketPrice({ symbol: 'BTC' });
  assert.deepEqual(
    requests.map((r) => r.userAgent),
    [`${PLAIN} surf-devkit/0.1.0 template/market agent/codex`, PLAIN],
  );
});

// Every credential source, on the built-in transport path (deps.fetch, public API) where
// machine credentials are looked up. The CLI config holds telemetry_disabled: true to show
// that the CLI's own switch does not decide the label.
const CLI_CONFIG = JSON.stringify({ 'surf:default': { api_key: FAKE_KEY }, telemetry_disabled: true });
const CREDENTIAL_PATHS = {
  anonymous: { options: { authMode: 'anonymous' }, deps: { config: CLI_CONFIG }, source: 'anonymous' },
  'apiKey option': { options: { apiKey: FAKE_KEY }, deps: {}, source: 'option' },
  SURF_API_KEY: { options: {}, deps: { env: { SURF_API_KEY: FAKE_KEY } }, source: 'env' },
  'CLI keychain': { options: {}, deps: { platform: 'darwin', keychain: FAKE_KEY }, source: 'cli-keychain' },
  'CLI config file': { options: {}, deps: { config: CLI_CONFIG }, source: 'cli-config' },
};

for (const [name, setup] of Object.entries(CREDENTIAL_PATHS)) {
  test(`${name}: the label follows only the opt-out variables, per request, and never carries the key`, async () => {
    const devkit = { version: '0.1.0', template: 'market', agent: 'codex' };
    const labelled = `${PLAIN} surf-devkit/0.1.0 template/market agent/codex`;
    const run = async (options) => {
      const env = { ...setup.deps.env };
      const { fetch, requests } = mockFetch();
      const clientDeps = { ...deps({ ...setup.deps, env }), fetch };
      const client = createClient({ ...setup.options, ...options }, clientDeps);
      assert.equal(await client.authSource(), setup.source);
      await client.marketPrice({ symbol: 'BTC' });
      env.DO_NOT_TRACK = '1';
      await client.marketPrice({ symbol: 'BTC' });
      delete env.DO_NOT_TRACK;
      env.SURF_TELEMETRY_DISABLED = '1';
      await client.get('/v1/market/ranking', { limit: 1 });
      delete env.SURF_TELEMETRY_DISABLED;
      await client.get('/v1/market/ranking', { limit: 1 });
      return { uas: requests.map((r) => r.userAgent), calls: clientDeps.calls };
    };
    const withLabel = await run({ devkit });
    assert.deepEqual(withLabel.uas, [labelled, PLAIN, PLAIN, labelled]);
    for (const ua of withLabel.uas) assert.ok(!ua.includes(FAKE_KEY));
    // Same requests and the same credential reads as a client without the label.
    const without = await run({});
    assert.deepEqual(without.uas, [PLAIN, PLAIN, PLAIN, PLAIN]);
    assert.deepEqual(withLabel.calls, without.calls);
  });
}
