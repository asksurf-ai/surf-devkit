// scripts/e2e/upstream-guard.mjs with the real SDK, offline: each case runs a child
// Node process with the guard preloaded, as the end-to-end test does for the app server.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromeArgs } from '../scripts/e2e/browser.mjs';
import { SAMPLES, samplesInWindow, seriesEnd, syntheticSeries } from '../scripts/e2e/synthetic-market.mjs';
import { REPO_ROOT, childEnv, makeTempDir, missingModule } from '../scripts/lib.mjs';

const GUARD = pathToFileURL(path.join(REPO_ROOT, 'scripts/e2e/upstream-guard.mjs')).href;
const SDK = pathToFileURL(path.join(REPO_ROOT, 'packages/sdk/src/index.js')).href;
const END_MS = seriesEnd(Date.UTC(2026, 0, 31, 12, 34));
const needsSdk = { skip: missingModule('sdk') ?? false };

// Runs `code` (an ES module body) with the guard; returns its JSON output and the guard log.
function runGuarded(code, { upstream = 'synthetic', scenario = 'ok', log = [] } = {}) {
  const dir = makeTempDir('surf-e2e-guard');
  const logFile = path.join(dir, 'upstream.jsonl');
  fs.writeFileSync(logFile, log.map((e) => `${JSON.stringify(e)}\n`).join(''));
  try {
    const result = spawnSync(process.execPath, ['--import', GUARD, '--input-type=module', '-e', code], {
      env: childEnv({
        HOME: dir,
        SURF_AUTH_MODE: 'anonymous',
        SURF_E2E_UPSTREAM: upstream,
        SURF_E2E_SCENARIO: scenario,
        SURF_E2E_END_MS: String(END_MS),
        SURF_E2E_LOG: logFile,
      }),
      encoding: 'utf8',
      timeout: 20_000,
    });
    assert.equal(result.status, 0, result.stderr);
    const entries = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return { out: JSON.parse(result.stdout), entries: entries.slice(log.length) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const SDK_CALLS = `
  import { createSurfClient } from ${JSON.stringify(SDK)};
  const client = createSurfClient();
  const out = {};
  for (const symbol of ['BTC', 'ETH']) {
    try { out[symbol] = await client.marketPrice({ symbol, days: 30 }); }
    catch (err) { out[symbol] = { status: err.status, code: err.code }; }
  }
  console.log(JSON.stringify(out));
`;

test('synthetic upstream: the real SDK returns the synthetic series, one anonymous request per coin', needsSdk, () => {
  const { out, entries } = runGuarded(SDK_CALLS);
  for (const symbol of ['BTC', 'ETH']) {
    assert.deepEqual(out[symbol], { symbol, points: syntheticSeries(symbol, END_MS) });
  }
  assert.deepEqual(entries.map((e) => [e.kind, e.symbol, e.status]), [['upstream', 'BTC', 200], ['upstream', 'ETH', 200]]);
  for (const e of entries) assert.ok(!e.headers.includes('authorization'), e.headers.join());
});

for (const [scenario, code] of [['401', 'UNAUTHORIZED'], ['402', 'FREE_QUOTA_EXHAUSTED']]) {
  test(`synthetic upstream ${scenario}: the SDK gets the error once per coin`, needsSdk, () => {
    const { out, entries } = runGuarded(SDK_CALLS, { scenario });
    assert.deepEqual(out, { BTC: { status: Number(scenario), code }, ETH: { status: Number(scenario), code } });
    assert.equal(entries.filter((e) => e.kind === 'upstream').length, 2);
  });
}

test('the guard refuses other hosts, other queries, credentials and raw sockets', () => {
  const { out, entries } = runGuarded(`
    import net from 'node:net';
    const tries = [
      ['https://example.com/', {}],
      ['https://api.asksurf.ai/gateway/v1/market/price?symbol=BTC&time_range=7d', {}],
      ['https://api.asksurf.ai/gateway/v1/market/price?symbol=BTC&time_range=30d&x=1', {}],
      ['https://api.asksurf.ai/gateway/v1/market/price?symbol=BTC&time_range=30d', { headers: { authorization: 'Bearer test-not-a-real-key' } }],
    ];
    const out = [];
    for (const [url, init] of tries) out.push(await fetch(url, init).then(() => 'answered', () => 'refused'));
    try { net.connect({ host: 'example.com', port: 443 }); out.push('connected'); } catch { out.push('refused'); }
    console.log(JSON.stringify(out));
  `);
  assert.deepEqual(out, ['refused', 'refused', 'refused', 'refused', 'refused']);
  assert.deepEqual(entries.map((e) => e.reason ?? e.kind), [
    'host not allowed',
    'query not allowed',
    'query not allowed',
    'credential header authorization',
    'net-blocked',
  ]);
});

test('live mode never sends a second request for the same coin', () => {
  const earlier = [{ kind: 'upstream', mode: 'live', symbol: 'BTC', status: null, headers: [] }];
  const { out, entries } = runGuarded(
    `const r = await fetch('https://api.asksurf.ai/gateway/v1/market/price?symbol=BTC&time_range=30d').then(() => 'answered', () => 'refused');
     console.log(JSON.stringify(r));`,
    { upstream: 'live', log: earlier },
  );
  assert.equal(out, 'refused');
  assert.deepEqual(entries.map((e) => [e.kind, e.reason]), [['blocked', 'second request for BTC']]);
});

test('synthetic series: 30 days hourly, ending at the last full hour', () => {
  const points = syntheticSeries('ETH', END_MS);
  assert.equal(points.length, SAMPLES);
  assert.equal(points.at(-1).time, Date.UTC(2026, 0, 31, 12));
  assert.ok(points.every((p, i) => i === 0 || p.time - points[i - 1].time === 3_600_000));
  assert.deepEqual(['24H', '7D', '30D'].map((tf) => samplesInWindow(points, tf)), [25, 169, 720]);
});

test('Chrome keeps its sandbox and reaches only loopback', () => {
  const args = chromeArgs({ profileDir: '/tmp/profile', proxyPort: 9 });
  assert.ok(!args.some((a) => /no-sandbox|disable-setuid-sandbox|remote-debugging-port/.test(a)), args.join(' '));
  assert.ok(args.includes('--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'));
  assert.ok(args.includes('--proxy-server=http://127.0.0.1:9'));
});
