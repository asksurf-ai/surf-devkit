#!/usr/bin/env node
// End-to-end test of a generated app in a real browser. CI only (see docs/e2e.md).
//
//   node scripts/e2e/run-e2e.mjs --build <new app dir>
//   node scripts/e2e/run-e2e.mjs --upstream synthetic --out <evidence dir> [--app <built app>]
//   node scripts/e2e/run-e2e.mjs --upstream live [--app <built app>]
//
// --build (or a run without --app) runs node bin/create-surf-app.mjs into a new
// directory, then npm ci --ignore-scripts and npm run build. Each scenario then starts its own
// `npm run start` on a free 127.0.0.1 port (so no cache is shared), with an empty
// HOME, SURF_AUTH_MODE=anonymous and scripts/e2e/upstream-guard.mjs preloaded,
// drives the page with the system Chrome and stops the server again.
//
// synthetic: the upstream API is answered with made-up data (ok, 401, 402); no
//   request leaves the machine. Screenshots and a summary go to --out.
// live: one page load, so one GET /api/market and one real anonymous request per
//   coin. Writes no files and prints no prices: only checks and their results.

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { REPO_ROOT, childEnv, makeTempDir, npmEnv } from '../lib.mjs';
import { findChrome, launchBrowser } from './browser.mjs';
import { createResults } from './results.mjs';
import { DAY_MS, HOUR_MS, SYMBOLS, samplesInWindow, seriesEnd, syntheticSeries } from './synthetic-market.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GUARD_URL = pathToFileURL(path.join(HERE, 'upstream-guard.mjs')).href;
const VIEWPORTS = {
  desktop: { width: 1440, height: 900, mobile: false },
  mobile: { width: 390, height: 844, mobile: true },
};
const PAIR = { BTC: 'BTC/USD', ETH: 'ETH/USD' };
const NAME = { BTC: 'Bitcoin', ETH: 'Ethereum' };
const TIMEFRAMES = ['24H', '7D', '30D'];
// Text that must never reach the page: credentials, local paths, upstream hosts, stack frames.
const SENSITIVE_TEXT = /Bearer\s|\bsk[-_][A-Za-z0-9]{6,}|\/home\/|\/Users\/|\/tmp\/|node_modules|api\.asksurf\.ai|\bat \S+ \(|Synthetic 40/;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- results

const { results, record, summaryMarkdown, exitCode, failed, passed } = createResults();

// ---------------------------------------------------------------- app and server

function run(cmd, args, cwd, env) {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd, env, stdio: 'inherit' });
}

function buildApp(appDir, work) {
  const home = mkdir(work, 'build-home');
  const env = npmEnv({ HOME: home, SURF_AUTH_MODE: 'anonymous', npm_config_registry: 'https://registry.npmjs.org/' });
  run(process.execPath, [path.join(REPO_ROOT, 'bin', 'create-surf-app.mjs'), appDir], work, env);
  run('npm', ['ci', '--ignore-scripts'], appDir, env);
  run('npm', ['run', 'build'], appDir, env);
  return appDir;
}

function mkdir(...parts) {
  const dir = path.join(...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function canConnect(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    socket.setTimeout(1000, () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

function canListen(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

function groupAlive(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readLog(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

// Starts `npm run start` for one scenario, runs fn, and always stops the whole
// process group and checks that the port is free again.
async function withServer(appDir, work, { name, upstream, scenario = '', endMs = '' }, fn) {
  const dir = mkdir(work, `server-${name}`);
  const home = mkdir(dir, 'home');
  const logFile = path.join(dir, 'upstream.jsonl');
  const port = await freePort();
  const env = npmEnv({
    HOME: home,
    SURF_AUTH_MODE: 'anonymous',
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${GUARD_URL}`].filter(Boolean).join(' '),
    SURF_E2E_UPSTREAM: upstream,
    SURF_E2E_SCENARIO: scenario,
    SURF_E2E_END_MS: String(endMs),
    SURF_E2E_LOG: logFile,
  });
  if (Object.hasOwn(env, 'SURF_API_KEY')) throw new Error('SURF_API_KEY must not reach the server');

  const child = spawn('npm', ['run', 'start', '--', '--port', String(port)], {
    cwd: appDir,
    env,
    detached: true, // own process group: npm, sh and next stop together
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const keep = (chunk) => {
    output = (output + chunk).slice(-4000);
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  let exited = false;
  const exit = new Promise((resolve) => child.once('exit', () => resolve((exited = true))));

  try {
    const deadline = Date.now() + 60_000;
    while (!(await canConnect('127.0.0.1', port))) {
      if (exited) throw new Error(`server exited before listening:\n${output}`);
      if (Date.now() > deadline) throw new Error(`server did not listen on 127.0.0.1:${port} within 60 s:\n${output}`);
      await sleep(250);
    }
    const lan = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal);
    if (lan) record(name, 'server-binds-loopback-only', !(await canConnect(lan.address, port)), `port ${port} not reachable on a non-loopback interface`);
    else record(name, 'server-binds-loopback-only', null, 'no non-loopback interface to probe');
    // No page request until the guard is known to run inside the Next.js server process.
    const ready = readLog(logFile).filter((e) => e.kind === 'ready' && e.mode === upstream && /\bnext\b/.test(e.main));
    if (!record(name, 'guard-loaded-in-server', ready.length > 0, ready.length ? `${upstream} guard active in the next process` : 'guard not loaded in the server')) {
      throw new Error('upstream guard is not active in the server; no request sent');
    }
    await fn({ base: `http://127.0.0.1:${port}`, readLog: () => readLog(logFile) });
  } catch (err) {
    record(name, 'scenario-completed', false, err.message.split('\n')[0]);
    if (upstream === 'live') console.error('server output withheld in live runs');
    else console.error(output);
  } finally {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // already gone
    }
    const stopped = await Promise.race([exit, sleep(10_000).then(() => false)]);
    if (!stopped) {
      process.kill(-child.pid, 'SIGKILL');
      await exit;
    }
    let released = false;
    for (const until = Date.now() + 10_000; Date.now() < until && !released; await sleep(250)) {
      released = !groupAlive(child.pid) && !(await canConnect('127.0.0.1', port)) && (await canListen(port));
    }
    if (!released && groupAlive(child.pid)) process.kill(-child.pid, 'SIGKILL');
    record(name, 'server-stopped-port-released', released, `${stopped ? 'SIGTERM' : 'SIGKILL'}, port ${port}`);
  }
}

function checkUpstream(name, log) {
  const calls = log.filter((e) => e.kind === 'upstream');
  const symbols = calls.map((e) => e.symbol).sort().join(',');
  record(name, 'upstream-one-request-per-coin', calls.length === 2 && symbols === 'BTC,ETH', `${calls.length} requests (${symbols || 'none'})`);
  record(
    name,
    'upstream-no-credentials',
    calls.every((e) => !e.headers.includes('authorization')),
    `headers sent: ${[...new Set(calls.flatMap((e) => e.headers))].join(', ') || 'none'}`,
  );
  const refused = log.filter((e) => e.kind === 'blocked' || e.kind === 'net-blocked');
  record(
    name,
    'server-no-other-egress',
    refused.length === 0,
    refused.length ? refused.map((e) => `${e.target ?? e.host} (${e.reason ?? 'socket'})`).join('; ') : 'only the market-price requests above',
  );
  return calls.length;
}

// ---------------------------------------------------------------- page

// Runs in the page (passed as source text), never in Node.
function snapshotInPage() {
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);
  const cards = {};
  for (const card of document.querySelectorAll('.market-quote')) {
    const pair = text(card.querySelector('.market-quote-top .ui-label'));
    if (!pair) continue;
    cards[pair] = {
      price: text(card.querySelector('.market-quote-price')),
      selected: card.getAttribute('data-selected') === 'true',
    };
  }
  const pressed = (group) =>
    [...document.querySelectorAll(`[aria-label="${group}"] button`)].filter((b) => b.getAttribute('aria-pressed') === 'true').map(text);
  const svg = document.querySelector('svg.ui-chart');
  const chartSection = document.querySelector('section[aria-label$="price chart"], section[aria-label$="candlestick chart"]');
  return {
    loaded: document.querySelectorAll('.market-quote .market-quote-price').length === 2 || document.querySelector('[role="alert"]') !== null,
    cards,
    panel: chartSection?.getAttribute('aria-label') ?? null,
    selectedPair: text(document.querySelector('.market-quote[data-selected="true"] .market-quote-top .ui-label')),
    hero: text(document.querySelector('.market-quote[data-selected="true"] .market-quote-price')),
    chartLabel: svg ? svg.getAttribute('aria-label') : null,
    footerSample: text(document.querySelector('.ui-footer span')),
    timeframe: pressed('Timeframe'),
    tooltipPrice: text(document.querySelector(".ui-tooltip[data-active='true'] b")),
    inspecting: document.querySelector('.market-ohlc') !== null,
    inspectingPrice: text(document.querySelector('.market-ohlc b')),
    alertBadge: text(document.querySelector('[role="alert"] .ui-state-code')),
    alertText: text(document.querySelector('[role="alert"]')),
    alertHasRetry: document.querySelector('[role="alert"] button') !== null,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    bodyText: document.body.innerText,
  };
}

function segmentButtonInPage(group, label) {
  return [...document.querySelectorAll(`[aria-label="${group}"] button`)].find((b) => b.textContent.trim() === label);
}

function assetCardInPage(pair) {
  return [...document.querySelectorAll('.market-quote')].find(
    (c) => c.querySelector('.market-quote-top .ui-label')?.textContent.trim() === pair,
  );
}

const inPage = (fn, ...args) => `(${fn})(${args.map((a) => JSON.stringify(a)).join(', ')})`;
const SNAPSHOT = inPage(snapshotInPage);
const LOADED = `${SNAPSHOT}.loaded`;

const money = (text) => (text && /\d/.test(text) ? Number(text.replace(/[^0-9.]/g, '')) : NaN);
const samePrice = (a, b) => Number.isFinite(a) && Math.abs(a - b) < 0.005;

// Records what Chrome requests, the /api/market bodies and console errors.
function instrument(page) {
  const state = { requests: [], responses: new Map(), apiBodies: [], consoleErrors: [] };
  page.on('Network.requestWillBeSent', ({ request }) => state.requests.push(request.url));
  page.on('Network.responseReceived', ({ requestId, response }) => {
    state.responses.set(requestId, { url: response.url, status: response.status });
  });
  page.on('Network.loadingFinished', ({ requestId }) => {
    const response = state.responses.get(requestId);
    if (!response || new URL(response.url).pathname !== '/api/market') return;
    state.apiBodies.push(
      page
        .send('Network.getResponseBody', { requestId })
        .then(({ body }) => ({ status: response.status, body: JSON.parse(body) }))
        .catch((err) => ({ status: response.status, body: null, error: err.message })),
    );
  });
  page.on('Runtime.consoleAPICalled', ({ type, args }) => {
    if (type === 'error' || type === 'assert') state.consoleErrors.push(`console.${type}: ${args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
  });
  page.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
    state.consoleErrors.push(`exception: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
  });
  page.on('Log.entryAdded', ({ entry }) => {
    // Failed HTTP statuses are checked separately below.
    if (entry.level === 'error' && entry.source !== 'network') state.consoleErrors.push(`log: ${entry.text}`);
  });
  return state;
}

// GET /api/market requests the browser sent (Network.requestWillBeSent), answered or not.
const apiRequestCount = (state) => state.requests.filter((u) => new URL(u).pathname === '/api/market').length;

// Response bodies arrive as separate protocol events: wait until `count` are in.
async function apiResponses(state, count = 1, timeoutMs = 5000) {
  for (const until = Date.now() + timeoutMs; state.apiBodies.length < count && Date.now() < until; ) await sleep(50);
  return Promise.all(state.apiBodies);
}

// apiStatus: the status GET /api/market must answer with (null: not checked here).
function checkPageHygiene(name, state, origin, { apiStatus, quiet = false }) {
  const outside = state.requests.filter((u) => !(u.startsWith(`${origin}/`) || u.startsWith('data:') || u.startsWith('blob:')));
  record(
    name,
    'browser-loopback-only',
    outside.length === 0,
    outside.length ? outside.map((u) => new URL(u).host).join(' ') : `${state.requests.length} requests, all to ${origin}`,
  );
  const bad = [...state.responses.values()].filter((r) => {
    const { pathname } = new URL(r.url);
    if (pathname === '/api/market') return apiStatus !== null && r.status !== apiStatus;
    if (pathname === '/favicon.ico') return false; // the template ships no icon
    return r.status >= 400;
  });
  record(name, 'http-statuses', bad.length === 0, bad.map((r) => `${new URL(r.url).pathname} ${r.status}`).join('; '));
  const errors = state.consoleErrors;
  record(name, 'no-console-errors', errors.length === 0, quiet ? `${errors.length} errors` : errors.slice(0, 3).join(' | ').slice(0, 300));
}

// Polls the page until predicate(snapshot) holds; returns the last snapshot either way.
async function settle(page, predicate, timeoutMs = 5000) {
  let snap;
  for (const until = Date.now() + timeoutMs; Date.now() < until; await sleep(100)) {
    snap = await page.evaluate(SNAPSHOT);
    if (predicate(snap)) break;
  }
  return snap;
}

// ---------------------------------------------------------------- synthetic scenarios

function checkApiSnapshot(name, api, series, expectCached) {
  const body = api?.body;
  record(name, 'api-200', api?.status === 200 && body?.error === null, `HTTP ${api?.status}`);
  record(name, 'api-cache', body?.cached === expectCached, `cached=${body?.cached} (expected ${expectCached})`);
  for (const sym of SYMBOLS) {
    const asset = body?.assets?.[sym];
    const expected = series[sym];
    const same =
      asset?.status === 'ok' &&
      asset.points.length === expected.length &&
      asset.points.every((p, i) => p.time === expected[i].time && p.price === expected[i].price) &&
      asset.latestPrice === expected.at(-1).price;
    record(name, `api-${sym}-series`, same, `${asset?.points?.length ?? 0} ascending hourly points equal to the synthetic series`);
  }
}

async function checkDashboard(name, page, { touch, series, evidence, prefix }) {
  let maxOverflow = 0;
  const look = async (predicate, timeoutMs) => {
    const snap = await settle(page, predicate, timeoutMs);
    maxOverflow = Math.max(maxOverflow, snap.overflow);
    return snap;
  };
  const press = async (elementExpression) => {
    const { x, y } = await page.centre(elementExpression);
    if (touch) await page.tap(x, y);
    else await page.mouseClick(x, y);
  };

  let snap = await look((s) => s.chartLabel !== null);
  for (const sym of SYMBOLS) {
    const card = snap.cards[PAIR[sym]];
    const latest = series[sym].at(-1).price;
    record(name, `${sym}-card-price`, samePrice(money(card?.price), latest), `shows ${card?.price}, synthetic latest ${latest}`);
  }
  await page.screenshot(path.join(evidence, `${prefix}-btc-30d.png`));

  for (const sym of SYMBOLS) {
    if (sym !== 'BTC') await press(inPage(assetCardInPage, PAIR[sym]));
    snap = await look((s) => s.panel === `${NAME[sym]} price chart` && s.selectedPair === PAIR[sym]);
    record(
      name,
      `${sym}-selected`,
      snap.panel === `${NAME[sym]} price chart` && samePrice(money(snap.hero), series[sym].at(-1).price),
      `${snap.panel}, headline ${snap.hero}`,
    );

    for (const tf of TIMEFRAMES) {
      const n = samplesInWindow(series[sym], tf);
      await press(inPage(segmentButtonInPage, 'Timeframe', tf));
      snap = await look((s) => s.timeframe[0] === tf && s.chartLabel?.includes(`${tf} price in USD. ${n} samples`));
      record(
        name,
        `${sym}-${tf}`,
        snap.timeframe[0] === tf &&
          snap.chartLabel?.includes(`${tf} price in USD. ${n} samples`) &&
          snap.footerSample === `${n} samples · ${PAIR[sym]} · ${tf}`,
        `expected ${n} samples; footer "${snap.footerSample}"`,
      );
    }

    // Tooltip on the 30D chart: mouse hover on desktop, a held touch on mobile.
    const svg = await page.centre(`document.querySelector('svg.ui-chart')`);
    const x = svg.left + svg.width * 0.4;
    if (touch) await page.touchStart(x, svg.y);
    else await page.mouseMove(x, svg.y);
    snap = await look((s) => s.tooltipPrice !== null);
    const tip = money(snap.tooltipPrice);
    const isSample = series[sym].some((p) => samePrice(tip, p.price));
    record(
      name,
      `${sym}-${touch ? 'touch' : 'hover'}-tooltip`,
      isSample && snap.inspecting && samePrice(money(snap.inspectingPrice), tip),
      `tooltip ${snap.tooltipPrice ?? 'missing'} ${isSample ? 'is' : 'is not'} a synthetic ${sym} sample; readout follows: ${samePrice(money(snap.inspectingPrice), tip)}`,
    );
    await page.screenshot(path.join(evidence, `${prefix}-${sym.toLowerCase()}-tooltip.png`));
    if (touch) {
      await page.touchEnd();
    } else {
      await page.mouseMove(2, 2);
      snap = await look((s) => s.tooltipPrice === null);
      record(name, `${sym}-tooltip-hides`, snap.tooltipPrice === null, 'pointer left the chart');
    }
  }

  await press(inPage(assetCardInPage, PAIR.BTC));
  snap = await look((s) => s.panel === 'Bitcoin price chart');
  record(name, 'switch-back-via-asset-card', snap.panel === 'Bitcoin price chart' && snap.selectedPair === PAIR.BTC, snap.panel ?? 'no chart');
  record(name, 'no-horizontal-overflow', maxOverflow <= 0, `max overflow ${maxOverflow}px`);
}

async function checkFailure(name, page, state, { status, code, evidenceFile, readLog }) {
  const apis = await apiResponses(state);
  const body = apis[0]?.body;
  record(name, 'api-error-status', apis[0]?.status === status && body?.error?.code === code, `HTTP ${apis[0]?.status} ${body?.error?.code}`);
  record(
    name,
    'api-no-made-up-data',
    SYMBOLS.every((s) => body?.assets?.[s]?.status === 'error' && body.assets[s].points.length === 0 && body.assets[s].latestPrice === null),
    'both coins: status error, no points, no price',
  );
  const snap = await page.evaluate(SNAPSHOT);
  const expectedHint = body?.error?.hint;
  const hasHint = typeof expectedHint === 'string' && expectedHint.length > 0 && snap.alertText?.includes(expectedHint) === true;
  record(
    name,
    'ui-error-banner',
    snap.alertBadge === `${code} · ${status}` && !snap.alertHasRetry && hasHint,
    `${snap.alertBadge}; hint shown: ${hasHint}; retryable button hidden for ${status}`,
  );
  record(
    name,
    'ui-no-made-up-quote',
    snap.chartLabel === null && snap.hero === null && Object.keys(snap.cards).length === 0,
    `chart drawn: ${snap.chartLabel !== null}; cards rendered: ${Object.keys(snap.cards).length}`,
  );
  const leak = SENSITIVE_TEXT.exec(snap.bodyText);
  record(name, 'ui-no-sensitive-text', !leak, leak ? `found "${leak[0]}"` : 'no credentials, paths, hosts, stack frames or raw upstream text');
  await page.screenshot(evidenceFile);

  // Nothing may retry on its own: wait, then count again.
  await sleep(3000);
  const browserCalls = apiRequestCount(state);
  record(name, 'no-retry-browser', browserCalls === 1, `${browserCalls} GET /api/market after 3 s`);
  const upstreamCalls = readLog().filter((e) => e.kind === 'upstream').length;
  record(name, 'no-retry-upstream', upstreamCalls === 2, `${upstreamCalls} upstream requests after 3 s`);
}

async function runSynthetic(appDir, work, browser, evidence) {
  const endMs = seriesEnd();
  const series = Object.fromEntries(SYMBOLS.map((s) => [s, syntheticSeries(s, endMs)]));

  // Desktop, then mobile against the same server: the second load comes from its 60 s cache.
  await withServer(appDir, work, { name: 'ok', upstream: 'synthetic', scenario: 'ok', endMs }, async ({ base, readLog }) => {
    const started = Date.now();
    for (const [label, viewport] of Object.entries(VIEWPORTS)) {
      const name = `ok/${label}`;
      const page = await browser.newPage(viewport);
      const state = instrument(page);
      await page.navigate(`${base}/`);
      await page.waitFor(LOADED, { timeoutMs: 30_000, what: 'both asset cards' });
      const [api] = await apiResponses(state);
      checkApiSnapshot(name, api, series, label !== 'desktop');
      await checkDashboard(name, page, { touch: viewport.mobile, series, evidence, prefix: label });
      checkPageHygiene(name, state, base, { apiStatus: 200 });
      await page.close();
    }
    const calls = checkUpstream('ok', readLog());
    if (calls !== 2) record('ok', 'within-cache-ttl', null, `both viewports took ${Math.round((Date.now() - started) / 1000)} s (cache TTL 60 s)`);
  });

  const failures = [
    { status: 401, code: 'UNAUTHORIZED', viewport: 'desktop' },
    { status: 402, code: 'FREE_QUOTA_EXHAUSTED', viewport: 'mobile' },
  ];
  for (const { status, code, viewport } of failures) {
    const name = `${status}/${viewport}`;
    await withServer(appDir, work, { name: String(status), upstream: 'synthetic', scenario: String(status), endMs }, async ({ base, readLog }) => {
      const page = await browser.newPage(VIEWPORTS[viewport]);
      const state = instrument(page);
      await page.navigate(`${base}/`);
      await page.waitFor(LOADED, { timeoutMs: 30_000, what: 'both asset cards' });
      await checkFailure(name, page, state, { status, code, readLog, evidenceFile: path.join(evidence, `error-${status}-${viewport}.png`) });
      checkPageHygiene(name, state, base, { apiStatus: status });
      checkUpstream(String(status), readLog());
      await page.close();
    });
  }
}

// ---------------------------------------------------------------- live scenario

// Checks the real series without printing prices.
function checkLiveSeries(sym, points) {
  const name = `live/${sym}`;
  const now = Date.now();
  record(name, 'sample-count', points.length >= 650 && points.length <= 780, `${points.length} points (30 days hourly is ~720)`);
  record(name, 'ascending', points.every((p, i) => i === 0 || p.time > points[i - 1].time), 'strictly increasing time');
  record(name, 'positive-prices', points.every((p) => Number.isFinite(p.price) && p.price > 0), 'finite, above zero');
  const steps = points.slice(1).map((p, i) => p.time - points[i].time).sort((a, b) => a - b);
  const median = steps[Math.floor(steps.length / 2)] ?? 0;
  record(name, 'hourly', Math.abs(median - HOUR_MS) <= 0.05 * HOUR_MS, `median step ${(median / 60_000).toFixed(1)} min`);
  const spanDays = points.length ? (points.at(-1).time - points[0].time) / DAY_MS : 0;
  record(name, 'span-30-days', spanDays >= 28.5 && spanDays <= 30.5, `${spanDays.toFixed(2)} days`);
  const ageMin = points.length ? (now - points.at(-1).time) / 60_000 : Infinity;
  record(name, 'fresh', ageMin >= -60 && ageMin <= 180, `newest point ${Math.round(ageMin)} min old`);
}

async function runLive(appDir, work, browser) {
  await withServer(appDir, work, { name: 'live', upstream: 'live' }, async ({ base, readLog }) => {
    const page = await browser.newPage(VIEWPORTS.desktop);
    const state = instrument(page);
    // The page load makes the only GET /api/market, which makes one request per coin.
    await page.navigate(`${base}/`);
    await page.waitFor(LOADED, { timeoutMs: 45_000, what: 'both asset cards' });
    const apis = await apiResponses(state);
    const log = readLog();
    checkUpstream('live', log);
    const statuses = log.filter((e) => e.kind === 'upstream-status').map((e) => `${e.symbol} HTTP ${e.status}`).join(', ') || 'no upstream answer';
    const body = apis[0]?.body;
    const ok = apis.length === 1 && apis[0].status === 200 && SYMBOLS.every((s) => body?.assets?.[s]?.status === 'ok');
    record(
      'live',
      'api-both-coins-ok',
      ok,
      ok ? `GET /api/market 200; upstream ${statuses}` : `GET /api/market HTTP ${apis[0]?.status} ${body?.error?.code ?? ''}; upstream ${statuses}; not retried`,
    );
    if (ok) {
      const snap = await page.evaluate(SNAPSHOT);
      for (const sym of SYMBOLS) {
        checkLiveSeries(sym, body.assets[sym].points);
        const shown = samePrice(money(snap.cards[PAIR[sym]]?.price), body.assets[sym].latestPrice);
        record(`live/${sym}`, 'page-shows-api-price', shown, shown ? 'asset card equals the API latest price' : 'asset card differs from the API');
      }
    }
    checkPageHygiene('live', state, base, { apiStatus: null, quiet: true });
    // Every request the browser sent, finished or not: exactly one, also after a pause.
    await sleep(2000);
    const browserCalls = apiRequestCount(state);
    record('live', 'browser-one-api-request', browserCalls === 1, `${browserCalls} GET /api/market sent by the browser`);
    await page.close();
  });
}

// ---------------------------------------------------------------- main

async function main() {
  const { values } = parseArgs({
    options: {
      build: { type: 'string' },
      upstream: { type: 'string' },
      out: { type: 'string' },
      app: { type: 'string' },
      keep: { type: 'boolean' },
    },
  });
  if (process.env.CI !== 'true' && process.env.SURF_E2E_ALLOW_LOCAL !== '1') {
    throw new Error('this installs third-party packages and starts a server and Chrome: it runs in CI. Set SURF_E2E_ALLOW_LOCAL=1 only in a disposable environment.');
  }
  if (values.build) {
    const work = makeTempDir('surf-devkit-e2e-build');
    try {
      buildApp(path.resolve(values.build), work);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
    return;
  }
  const live = values.upstream === 'live';
  if (!live && values.upstream !== 'synthetic') throw new Error('--upstream synthetic|live is required');
  if (!live && !values.out) throw new Error('--out <evidence dir> is required for synthetic runs');
  if (live && values.out) throw new Error('live runs write no evidence files');

  const evidence = live ? null : mkdir(path.resolve(values.out));
  const work = makeTempDir('surf-devkit-e2e');
  let browser;
  try {
    const appDir = values.app ? path.resolve(values.app) : buildApp(path.join(work, 'app'), work);
    browser = await launchBrowser({
      chromePath: findChrome(),
      profileDir: mkdir(work, 'chrome-profile'),
      env: childEnv({ HOME: mkdir(work, 'chrome-home') }),
    });
    console.log(`browser: ${browser.product}`);
    if (live) await runLive(appDir, work, browser);
    else await runSynthetic(appDir, work, browser, evidence);
  } catch (err) {
    record('setup', 'run', false, err.message.split('\n')[0]);
  } finally {
    if (browser) {
      await browser.close();
      const hosts = [...new Set(browser.blockedHosts)];
      record('browser', 'chrome-traffic-outside-loopback', null, hosts.length ? `refused by the local proxy: ${hosts.join(' ')}` : 'none attempted');
    }
    if (values.keep) console.log(`work dir kept at ${work}`);
    else fs.rmSync(work, { recursive: true, force: true });
  }

  const title = live ? 'Live anonymous API (one request per coin)' : 'Synthetic upstream (no external requests)';
  const summary = summaryMarkdown(title);
  if (evidence) {
    fs.writeFileSync(path.join(evidence, 'summary.md'), summary);
    fs.writeFileSync(path.join(evidence, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  console.log(exitCode() ? `${failed().length} check(s) failed, ${passed().length} passed` : `all ${passed().length} checks passed`);
  process.exitCode = exitCode();
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
