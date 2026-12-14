// Preloaded into the generated app's server with `--import` (through NODE_OPTIONS) by
// scripts/e2e/run-e2e.mjs. The app, its API route and the real @surf-ai/sdk run
// unchanged; only the server's outbound traffic is controlled here.
//
// Allowed: GET https://api.asksurf.ai/gateway/v1/market/price with exactly
// symbol=BTC|ETH and time_range=30d, and no credential header. Everything else that
// goes through fetch, and every non-loopback socket, is refused and logged.
//
//   SURF_E2E_UPSTREAM=synthetic  answer allowed requests with synthetic data
//                                (SURF_E2E_SCENARIO=ok|401|402, SURF_E2E_END_MS)
//   SURF_E2E_UPSTREAM=live       pass allowed requests to the real public API,
//                                at most once per symbol (no retries)
//   SURF_E2E_LOG                 JSON-lines log: request kinds, symbols, statuses and
//                                header names only; never header values or bodies.

import fs from 'node:fs';
import net from 'node:net';
import { UPSTREAM_ERRORS, upstreamPriceBody } from './synthetic-market.mjs';

const MODE = process.env.SURF_E2E_UPSTREAM;
const LOG = process.env.SURF_E2E_LOG;
const API_HOST = 'api.asksurf.ai';
const PRICE_PATH = '/gateway/v1/market/price';
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const CREDENTIAL_HEADERS = ['authorization', 'proxy-authorization', 'x-api-key', 'cookie'];

if (MODE !== 'synthetic' && MODE !== 'live') {
  throw new Error('upstream-guard: SURF_E2E_UPSTREAM must be "synthetic" or "live"');
}
if (!LOG) throw new Error('upstream-guard: SURF_E2E_LOG is required');

function log(entry) {
  fs.appendFileSync(LOG, `${JSON.stringify({ pid: process.pid, ...entry })}\n`);
}

function upstreamCalls(symbol) {
  const lines = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean) : [];
  return lines.map((line) => JSON.parse(line)).filter((e) => e.kind === 'upstream' && e.symbol === symbol).length;
}

// Returns the symbol for an allowed market-price request, else a refusal reason.
function classifyRequest(request) {
  const url = new URL(request.url);
  if (request.method !== 'GET') return { reason: `method ${request.method}` };
  if (url.protocol !== 'https:' || url.hostname !== API_HOST || url.port !== '') return { reason: 'host not allowed' };
  if (url.pathname !== PRICE_PATH) return { reason: 'path not allowed' };
  const keys = [...url.searchParams.keys()].sort();
  const symbol = url.searchParams.get('symbol');
  if (keys.join(',') !== 'symbol,time_range' || !['BTC', 'ETH'].includes(symbol) || url.searchParams.get('time_range') !== '30d') {
    return { reason: 'query not allowed' };
  }
  const credentials = CREDENTIAL_HEADERS.filter((name) => request.headers.has(name));
  if (credentials.length > 0) return { reason: `credential header ${credentials.join(',')}` };
  return { symbol };
}

function json(body, status) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const realFetch = globalThis.fetch;

globalThis.fetch = async function guardedFetch(input, init) {
  const request = new Request(input, init);
  const { symbol, reason } = classifyRequest(request);
  const target = `${new URL(request.url).origin}${new URL(request.url).pathname}`;
  if (!symbol) {
    log({ kind: 'blocked', target, reason });
    throw new TypeError(`upstream-guard: request refused (${reason})`);
  }

  if (MODE === 'synthetic') {
    const scenario = process.env.SURF_E2E_SCENARIO;
    const status = scenario === 'ok' ? 200 : Number(scenario);
    log({ kind: 'upstream', mode: MODE, symbol, status, headers: [...request.headers.keys()].sort() });
    if (status === 200) return json(upstreamPriceBody(symbol, Number(process.env.SURF_E2E_END_MS)), 200);
    if (UPSTREAM_ERRORS[status]) return json(UPSTREAM_ERRORS[status], status);
    throw new Error(`upstream-guard: unknown scenario ${scenario}`);
  }

  // live: one real request per symbol for the life of the test, never a retry.
  if (upstreamCalls(symbol) > 0) {
    log({ kind: 'blocked', target, reason: `second request for ${symbol}` });
    throw new TypeError('upstream-guard: one live request per symbol');
  }
  log({ kind: 'upstream', mode: MODE, symbol, status: null, headers: [...request.headers.keys()].sort() });
  const response = await realFetch(input, init);
  log({ kind: 'upstream-status', symbol, status: response.status });
  return response;
};

// Sockets: loopback always; the public API host only in live mode (for the fetch above).
function socketHost(args) {
  const first = args[0];
  if (Array.isArray(first)) return socketHost(first);
  if (first && typeof first === 'object') return first.path ? null : (first.host ?? first.hostname ?? 'localhost');
  if (typeof first === 'string' && Number.isNaN(Number(first))) return null; // IPC path
  return typeof args[1] === 'string' ? args[1] : 'localhost';
}

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(...args) {
  const host = socketHost(args);
  const bare = host?.replace(/^\[|\]$/g, '');
  if (host !== null && !LOOPBACK.has(bare) && !(MODE === 'live' && bare === API_HOST)) {
    log({ kind: 'net-blocked', host: bare });
    throw new Error(`upstream-guard: connection to ${bare} refused`);
  }
  return realConnect.apply(this, args);
};

// Both hooks are in place: tell the runner, which checks this comes from the server
// process (not only npm) before the page makes any request.
log({ kind: 'ready', mode: MODE, main: process.argv[1] ?? '' });
