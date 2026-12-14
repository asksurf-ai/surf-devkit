import 'server-only';
import type { ApiSection, SafeApiError } from '../api-types.ts';
import {
  ALL_ROWS,
  EVM_ADDRESS_PATTERN,
  PORTFOLIO_API_PATH,
  PORTFOLIO_REQUEST_TAG,
  TOKEN_ROWS,
  type ChainValue,
  type NetWorth24h,
  type NetWorthPoint,
  type PortfolioData,
  type PortfolioHoldings,
  type TokenHolding,
  type WalletLabels,
} from '../portfolio-types.ts';
import { invalidDataError } from './api-errors.ts';
import { loadSection, sectionsFailure, type ApiOptions, type ParseResult } from './api-loader.ts';
import { createApiRoute, optionalEnumParam, patternParam, type ApiRouteResult, type RequestLike } from './api-route.ts';
import {
  isRecord,
  nonNegativeOrNull,
  readDataArray,
  readDataObject,
  secondsToMs,
  textOrNull,
  type SurfDataGetter,
} from './surf-data.ts';

export interface PortfolioParams {
  address: string;
  /** `all` lifts the token row limit; the upstream call and the cache entry are the same either way. */
  rows: typeof ALL_ROWS | null;
}

export const MAX_CHAINS = 20;
/** Token rows in a normal response. */
export const MAX_TOKENS = TOKEN_ROWS;
/**
 * Token rows with `rows=all` ("Show all" in the UI). The cache keeps this many
 * per address, so "Show all" needs no second (slow, billed) upstream call.
 * About 2,400 rows for vitalik.eth on 2026-12-14, roughly 0.5 MB of JSON.
 */
export const MAX_TOKENS_ALL = 5_000;
export const DAY_MS = 86_400_000;
/** How far the 24h baseline sample may be from exactly 24 hours before the newest one. */
export const BASELINE_TOLERANCE_MS = 30 * 60_000;
const DETAIL_FIELDS = 'balance,tokens,labels';
/**
 * Timeout for the /v1/wallet/detail call only. The SDK default (15 s) is too
 * short for wallets with many holdings: on 2026-12-14 it took 33–41 s from the
 * Surf CLI and about 60 s through this route for 0xd8dA…6045 (vitalik.eth,
 * about 2,400 tokens). 90 s is 1.5× the slowest of those and stays under the
 * SDK's 120 s maximum. /v1/wallet/net-worth answered in about 2 s and keeps
 * the SDK default, so a stuck history call does not hold the page for 90 s.
 */
export const WALLET_DETAIL_TIMEOUT_MS = 90_000;

/**
 * Builds an SDK client; surf-client.ts passes createSurfClient. `timeoutMs`
 * undefined means the SDK default.
 */
export type WalletClientFactory = (options: { timeoutMs?: number }) => SurfDataGetter;

function readChains(value: unknown): ChainValue[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((raw) => {
      if (!isRecord(raw)) return [];
      const chain = textOrNull(raw.chain, 64);
      const usdValue = nonNegativeOrNull(raw.usd_value);
      return chain !== null && usdValue !== null && usdValue > 0 ? [{ chain, usdValue }] : [];
    })
    .sort((a, b) => b.usdValue - a.usdValue)
    .slice(0, MAX_CHAINS);
}

function readToken(raw: unknown): TokenHolding | null {
  if (!isRecord(raw)) return null;
  const symbol = textOrNull(raw.symbol, 32);
  const tokenAddress = textOrNull(raw.token_address, 128);
  const balance = textOrNull(raw.balance, 64);
  const priceUsd = nonNegativeOrNull(raw.price);
  const usdValue = nonNegativeOrNull(raw.usd_value);
  if (symbol === null || tokenAddress === null || balance === null || priceUsd === null || usdValue === null) {
    return null;
  }
  return {
    chain: textOrNull(raw.chain, 64),
    symbol,
    name: textOrNull(raw.name, 120),
    tokenAddress,
    balance,
    priceUsd,
    usdValue,
    isVerified: raw.is_verified === true,
  };
}

function readLabels(value: unknown): WalletLabels | null {
  if (!isRecord(value)) return null;
  const labels = Array.isArray(value.labels)
    ? value.labels.flatMap((item) => {
        const label = isRecord(item) ? textOrNull(item.label, 80) : null;
        return label === null ? [] : [label];
      })
    : [];
  return {
    entityName: textOrNull(value.entity_name, 120),
    entityType: textOrNull(value.entity_type, 60),
    labels: labels.slice(0, 20),
  };
}

/** Upstream part names in `data.errors[].field` (the response keys, not the `fields` request values). */
function failedParts(data: Record<string, unknown>): Set<string> {
  const failed = new Set<string>();
  if (Array.isArray(data.errors)) {
    for (const item of data.errors) {
      if (isRecord(item) && typeof item.field === 'string') failed.add(item.field);
    }
  }
  return failed;
}

/**
 * /v1/wallet/detail with fields=balance,tokens,labels. The upstream omits an
 * empty list, and reports a failed part in `errors` under its response key
 * (`active_chains`, `evm_balance`, `evm_tokens`) while also omitting it. So:
 * reported in errors → null (failed); absent without an error → empty.
 */
export function parseWalletDetail(body: unknown): ParseResult<PortfolioHoldings> {
  const data = readDataObject(body);
  if (data === null) return { ok: false, error: invalidDataError('Wallet holdings') };
  const failed = failedParts(data);

  const balance = isRecord(data.evm_balance) ? data.evm_balance : null;
  const totalUsd = failed.has('evm_balance') || !balance ? null : nonNegativeOrNull(balance.total_usd);

  let chains: ChainValue[] | null = readChains(data.active_chains);
  if (failed.has('active_chains')) {
    // evm_balance.chain_balances carries the same breakdown when it loaded.
    chains = balance && Array.isArray(balance.chain_balances) ? readChains(balance.chain_balances) : null;
  }

  const allTokens = failed.has('evm_tokens')
    ? null
    : (Array.isArray(data.evm_tokens) ? data.evm_tokens : [])
        .flatMap((raw) => readToken(raw) ?? [])
        .sort((a, b) => b.usdValue - a.usdValue);

  if (totalUsd === null && chains === null && allTokens === null) {
    return { ok: false, error: walletUnavailableError() };
  }
  return {
    ok: true,
    value: limitTokens(
      { totalUsd, chains, tokens: allTokens, tokensOmitted: 0, tokensOmittedUsd: 0, labels: readLabels(data.labels) },
      MAX_TOKENS_ALL,
    ),
  };
}

/**
 * Keeps the `limit` largest token rows. Rows dropped here are added to
 * `tokensOmitted` / `tokensOmittedUsd`, on top of any already omitted. Returns
 * a new object: the cached value is never changed.
 */
export function limitTokens(holdings: PortfolioHoldings, limit: number): PortfolioHoldings {
  const { tokens } = holdings;
  if (tokens === null || tokens.length <= limit) return holdings;
  const dropped = tokens.slice(limit);
  return {
    ...holdings,
    tokens: tokens.slice(0, limit),
    tokensOmitted: holdings.tokensOmitted + dropped.length,
    tokensOmittedUsd: holdings.tokensOmittedUsd + dropped.reduce((sum, t) => sum + t.usdValue, 0),
  };
}

/** The route's answer with the token list cut to the requested row limit. */
function withRowLimit(result: ApiRouteResult<PortfolioData>, limit: number): ApiRouteResult<PortfolioData> {
  const { body } = result;
  if (!body.ok || body.data.holdings.status !== 'ok') return result;
  const value = limitTokens(body.data.holdings.value, limit);
  if (value === body.data.holdings.value) return result;
  return { ...result, body: { ...body, data: { ...body.data, holdings: { status: 'ok', value, error: null } } } };
}

/**
 * /v1/wallet/net-worth: a time series of total value (up to 288 samples; the
 * spacing is set upstream). The 24h change compares the newest sample with the
 * sample closest to 24 hours earlier, and is null when no sample is within
 * BASELINE_TOLERANCE_MS of that time.
 */
export function parseNetWorth(body: unknown): ParseResult<NetWorth24h> {
  const items = readDataArray(body);
  if (items === null) return { ok: false, error: invalidDataError('Wallet net worth') };

  const points: NetWorthPoint[] = items
    .flatMap((raw) => {
      if (!isRecord(raw)) return [];
      const time = secondsToMs(raw.timestamp);
      const usdValue = nonNegativeOrNull(raw.usd_value);
      return time !== null && usdValue !== null ? [{ time, usdValue }] : [];
    })
    .sort((a, b) => a.time - b.time)
    .filter((point, i, all) => i === 0 || point.time !== all[i - 1]?.time);

  const latest = points[points.length - 1] ?? null;
  let baseline: NetWorthPoint | null = null;
  if (latest) {
    const target = latest.time - DAY_MS;
    for (const point of points) {
      const distance = Math.abs(point.time - target);
      if (distance <= BASELINE_TOLERANCE_MS && (!baseline || distance < Math.abs(baseline.time - target))) {
        baseline = point;
      }
    }
  }
  const changeUsd = latest && baseline ? latest.usdValue - baseline.usdValue : null;
  return {
    ok: true,
    value: {
      windowHours: 24,
      points,
      latestTime: latest?.time ?? null,
      endUsd: latest?.usdValue ?? null,
      baselineTime: baseline?.time ?? null,
      startUsd: baseline?.usdValue ?? null,
      changeUsd,
      changePct: changeUsd !== null && baseline && baseline.usdValue > 0 ? (changeUsd / baseline.usdValue) * 100 : null,
    },
  };
}

function walletUnavailableError(): SafeApiError {
  return {
    code: 'UPSTREAM_UNAVAILABLE',
    status: 502,
    title: 'Wallet holdings unavailable',
    message: 'The Surf wallet API could not load the balance, chains or tokens for this address.',
    hint: 'Retry in a moment. An empty wallet is shown as empty, not as this error.',
    retryable: true,
    autoRetry: false,
  };
}

function anonymousNotAllowed(): SafeApiError {
  return {
    code: 'UNAUTHORIZED',
    status: 401,
    title: 'Wallet data needs an API key',
    message: 'The Surf wallet endpoints do not accept anonymous requests, and SURF_AUTH_MODE=anonymous is set.',
    hint: 'Remove SURF_AUTH_MODE=anonymous and set SURF_API_KEY in .env.local (or log in with the Surf CLI), then retry.',
    retryable: false,
    autoRetry: false,
  };
}

/**
 * GET /api/portfolio?address=0x…[&rows=all] — two SDK calls per uncached
 * address. The cache is keyed by address only and holds up to MAX_TOKENS_ALL
 * token rows; each response is cut to MAX_TOKENS unless `rows=all`.
 */
export function createPortfolioApi(createClient: WalletClientFactory, options: ApiOptions = {}) {
  const route = createApiRoute<PortfolioParams, PortfolioData>(
    {
      path: PORTFOLIO_API_PATH,
      name: 'portfolio',
      requestTag: PORTFOLIO_REQUEST_TAG,
      params: {
        address: patternParam('address', EVM_ADDRESS_PATTERN, 'a 0x-prefixed 40-hex-digit EVM address', (a) =>
          a.toLowerCase(),
        ),
        rows: optionalEnumParam('rows', [ALL_ROWS]),
      },
      cacheKey: ({ address }) => address,
    },
    async ({ address }) => {
      const [holdings, netWorth]: [ApiSection<PortfolioHoldings>, ApiSection<NetWorth24h>] = await Promise.all([
        loadSection(
          () =>
            createClient({ timeoutMs: WALLET_DETAIL_TIMEOUT_MS }).get('/v1/wallet/detail', {
              address,
              fields: DETAIL_FIELDS,
            }),
          parseWalletDetail,
          'Wallet holdings',
        ),
        loadSection(() => createClient({}).get('/v1/wallet/net-worth', { address }), parseNetWorth, 'Wallet net worth'),
      ]);
      const failed = sectionsFailure([holdings, netWorth]);
      return failed ? { ok: false, error: failed } : { ok: true, data: { address, holdings, netWorth } };
    },
    {
      source: 'Surf wallet API',
      ...options,
      authorize: (authModeHint) => (authModeHint === 'anonymous' ? anonymousNotAllowed() : null),
    },
  );

  async function handle(request: RequestLike): Promise<ApiRouteResult<PortfolioData>> {
    const result = await route.handle(request);
    // The route has already validated the query; a rejected request has no data to cut.
    const all = result.body.ok && new URL(request.url).searchParams.get('rows') === ALL_ROWS;
    return withRowLimit(result, all ? MAX_TOKENS_ALL : MAX_TOKENS);
  }

  return { handle };
}
