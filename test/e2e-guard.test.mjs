// scripts/e2e/ pieces that can run offline: the upstream guard with the real SDK, the
// check results, the DevTools client and Chrome start-up failures.
//
// Guard cases run a child Node process with the guard preloaded, as the end-to-end test
// does for the app server. A trap is preloaded first and becomes the fetch underneath
// the guard: whatever the guard lets through lands in the trap and is refused, so these
// tests never reach the network even if the guard regresses.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { PassThrough } from 'node:stream';
import { Cdp, chromeArgs, launchBrowser } from '../scripts/e2e/browser.mjs';
import { createResults } from '../scripts/e2e/results.mjs';
import { SAMPLES, samplesInWindow, seriesEnd, syntheticSeries } from '../scripts/e2e/synthetic-market.mjs';
import { REPO_ROOT, childEnv, makeTempDir, missingModule } from '../scripts/lib.mjs';

const GUARD = pathToFileURL(path.join(REPO_ROOT, 'scripts/e2e/upstream-guard.mjs')).href;
const SDK = pathToFileURL(path.join(REPO_ROOT, 'packages/sdk/src/index.js')).href;
const END_MS = seriesEnd(Date.UTC(2026, 0, 31, 12, 34));
const needsSdk = { skip: missingModule('sdk') ?? false };
const TRAP =
  'data:text/javascript,' +
  encodeURIComponent(`import fs from 'node:fs';
    globalThis.fetch = async (input) => {
      fs.appendFileSync(process.env.E2E_TEST_TRAP_LOG, String(input instanceof Request ? input.url : input) + '\\n');
      throw new TypeError('offline trap: no real fetch in tests');
    };`);

// Runs `code` (an ES module body) with the trap and the guard; returns its JSON output,
// the guard log and the URLs that reached the trap (the fetch underneath the guard).
function runGuarded(code, { upstream = 'synthetic', scenario = 'ok', log = [] } = {}) {
  const dir = makeTempDir('surf-e2e-guard');
  const logFile = path.join(dir, 'upstream.jsonl');
  const trapFile = path.join(dir, 'trap.log');
  fs.writeFileSync(logFile, log.map((e) => `${JSON.stringify(e)}\n`).join(''));
  fs.writeFileSync(trapFile, '');
  try {
    const result = spawnSync(process.execPath, ['--import', TRAP, '--import', GUARD, '--input-type=module', '-e', code], {
      env: childEnv({
        E2E_TEST_TRAP_LOG: trapFile,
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
    const all = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).slice(log.length);
    const [ready, ...entries] = all;
    assert.deepEqual([ready.kind, ready.mode], ['ready', upstream], 'the guard logs that it is active before anything else');
    const underlying = fs.readFileSync(trapFile, 'utf8').split('\n').filter(Boolean);
    return { out: JSON.parse(result.stdout), entries, underlying };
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
  const { out, entries, underlying } = runGuarded(SDK_CALLS);
  assert.deepEqual(underlying, []);
  for (const symbol of ['BTC', 'ETH']) {
    assert.deepEqual(out[symbol], { symbol, points: syntheticSeries(symbol, END_MS) });
  }
  assert.deepEqual(entries.map((e) => [e.kind, e.symbol, e.status]), [['upstream', 'BTC', 200], ['upstream', 'ETH', 200]]);
  for (const e of entries) assert.ok(!e.headers.includes('authorization'), e.headers.join());
});

for (const [scenario, code] of [['401', 'UNAUTHORIZED'], ['402', 'FREE_QUOTA_EXHAUSTED']]) {
  test(`synthetic upstream ${scenario}: the SDK gets the error once per coin`, needsSdk, () => {
    const { out, entries, underlying } = runGuarded(SDK_CALLS, { scenario });
    assert.deepEqual(underlying, []);
    assert.deepEqual(out, { BTC: { status: Number(scenario), code }, ETH: { status: Number(scenario), code } });
    assert.equal(entries.filter((e) => e.kind === 'upstream').length, 2);
  });
}

test('the guard refuses other hosts, other queries, credentials and raw sockets', () => {
  const { out, entries, underlying } = runGuarded(`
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
  assert.deepEqual(underlying, []);
  assert.deepEqual(entries.map((e) => e.reason ?? e.kind), [
    'host not allowed',
    'query not allowed',
    'query not allowed',
    'credential header authorization',
    'net-blocked',
  ]);
});

const LIVE_BTC = `const r = await fetch('https://api.asksurf.ai/gateway/v1/market/price?symbol=BTC&time_range=30d').then(() => 'answered', () => 'refused');
  console.log(JSON.stringify(r));`;

test('live mode: the first request per coin goes to the fetch underneath (here the trap)', () => {
  const { entries, underlying } = runGuarded(LIVE_BTC, { upstream: 'live' });
  assert.deepEqual(underlying, ['https://api.asksurf.ai/gateway/v1/market/price?symbol=BTC&time_range=30d']);
  assert.deepEqual(entries.map((e) => [e.kind, e.symbol]), [['upstream', 'BTC']]);
});

test('live mode: a second request for the same coin never reaches the fetch underneath', () => {
  const earlier = [{ kind: 'upstream', mode: 'live', symbol: 'BTC', status: null, headers: [] }];
  const { out, entries, underlying } = runGuarded(LIVE_BTC, { upstream: 'live', log: earlier });
  assert.equal(out, 'refused');
  assert.deepEqual(underlying, []);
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

test('results: a check that is not true fails in the log, the summary and the exit code', () => {
  const lines = [];
  const r = createResults((line) => lines.push(line));
  r.record('ok/desktop', 'caption', undefined, 'caption missing');
  r.record('ok/desktop', 'empty', '');
  r.record('ok/desktop', 'passes', true);
  r.record('browser', 'info', null, 'reported only');
  assert.deepEqual(lines.map((l) => l.split(' ')[0]), ['FAIL', 'FAIL', 'PASS', 'INFO']);
  assert.deepEqual(r.results.map((x) => x.ok), [false, false, true, null]);
  const summary = r.summaryMarkdown('t');
  assert.match(summary, /: 2 failed/);
  assert.match(summary, /1 passed, 2 failed\./);
  assert.equal((summary.match(/\| \*\*FAIL\*\* \|/g) ?? []).length, 2);
  assert.equal(r.exitCode(), 1);
});

test('results: exit code 0 needs at least one pass and no failure', () => {
  const quiet = () => {};
  const none = createResults(quiet);
  assert.equal(none.exitCode(), 1);
  const infoOnly = createResults(quiet);
  infoOnly.record('s', 'info', null);
  assert.equal(infoOnly.exitCode(), 1);
  const good = createResults(quiet);
  good.record('s', 'a', true);
  good.record('s', 'b', null);
  assert.equal(good.exitCode(), 0);
  assert.match(good.summaryMarkdown('t'), /: passed/);
});

test('DevTools client: commands time out, and a closed pipe fails pending and later commands', async () => {
  const toChrome = new PassThrough();
  const fromChrome = new PassThrough();
  const cdp = new Cdp(toChrome, fromChrome, { timeoutMs: 50 });
  await assert.rejects(cdp.send('Browser.getVersion'), /no answer within 50 ms/);
  assert.equal(cdp.pending.size, 0);

  const answered = cdp.send('Browser.getVersion');
  const { id } = JSON.parse(toChrome.read().toString().split('\0').filter(Boolean).at(-1));
  fromChrome.write(`${JSON.stringify({ id, result: { product: 'Test/1' } })}\0`);
  assert.deepEqual(await answered, { product: 'Test/1' });

  const pending = cdp.send('Page.enable', {}, undefined, 60_000);
  fromChrome.end();
  await assert.rejects(pending, /DevTools pipe closed/);
  await assert.rejects(cdp.send('Page.enable'), /DevTools pipe closed/);
});

const listeningServers = () => process.getActiveResourcesInfo().filter((r) => r === 'TCPServerWrap').length;

// server.close() calls back before libuv has released the handle, so allow a moment;
// a proxy that was never closed keeps listening and fails this.
async function serversBackTo(count) {
  for (const until = Date.now() + 1000; Date.now() < until; await new Promise((r) => setTimeout(r, 10))) {
    if (listeningServers() === count) return count;
  }
  return listeningServers();
}

for (const [what, chromePath] of [
  ['is missing', '/nonexistent/google-chrome'],
  ['exits at once', process.execPath], // node rejects Chrome's flags and exits
]) {
  test(`Chrome start-up: when the binary ${what}, launch fails and the proxy is closed`, async () => {
    const before = listeningServers();
    const dir = makeTempDir('surf-e2e-chrome');
    try {
      await assert.rejects(launchBrowser({ chromePath, profileDir: dir, env: childEnv({ HOME: dir }), timeoutMs: 5000 }), /Chrome did not start/);
      assert.equal(await serversBackTo(before), before);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
