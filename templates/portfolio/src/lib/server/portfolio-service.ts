import 'server-only';
import type { ApiSection, SafeApiError } from '../api-types.ts';
import {
  EVM_ADDRESS_PATTERN,
  PORTFOLIO_API_PATH,
  PORTFOLIO_REQUEST_TAG,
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
import { createApiRoute, patternParam } from './api-route.ts';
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
}

export const MAX_CHAINS = 20;
export const MAX_TOKENS = 50;
const DETAIL_FIELDS = ['balance', 'tokens', 'labels'] as const;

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

/** /v1/wallet/detail with fields=balance,tokens,labels. Failed sub-resources are listed, not hidden. */
export function parseWalletDetail(body: unknown): ParseResult<PortfolioHoldings> {
  const data = readDataObject(body);
  if (data === null) return { ok: false, error: invalidDataError('Wallet holdings') };

  const balance = isRecord(data.evm_balance) ? data.evm_balance : null;
  const chains = readChains(data.active_chains);
  const tokens = Array.isArray(data.evm_tokens)
    ? data.evm_tokens.flatMap((raw) => readToken(raw) ?? []).sort((a, b) => b.usdValue - a.usdValue)
    : [];
  const failedFields = Array.isArray(data.errors)
    ? data.errors.flatMap((item) => {
        const field = isRecord(item) ? item.field : null;
        return typeof field === 'string' && (DETAIL_FIELDS as readonly string[]).includes(field) ? [field] : [];
      })
    : [];

  return {
    ok: true,
    value: {
      totalUsd: balance ? nonNegativeOrNull(balance.total_usd) : null,
      chains: chains.length > 0 || !balance ? chains : readChains(balance.chain_balances),
      tokens: tokens.slice(0, MAX_TOKENS),
      tokensOmitted: Math.max(0, tokens.length - MAX_TOKENS),
      labels: readLabels(data.labels),
      partialFieldErrors: [...new Set(failedFields)],
    },
  };
}

/** /v1/wallet/net-worth: about 288 five-minute samples over the last 24 hours. */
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

  const startUsd = points[0]?.usdValue ?? null;
  const endUsd = points[points.length - 1]?.usdValue ?? null;
  const changeUsd = startUsd !== null && endUsd !== null ? endUsd - startUsd : null;
  return {
    ok: true,
    value: {
      windowHours: 24,
      points,
      startUsd,
      endUsd,
      changeUsd,
      changePct: changeUsd !== null && startUsd ? (changeUsd / startUsd) * 100 : null,
    },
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

/** GET /api/portfolio?address=0x… — two SDK calls per uncached request. */
export function createPortfolioApi(client: () => SurfDataGetter, options: ApiOptions = {}) {
  return createApiRoute<PortfolioParams, PortfolioData>(
    {
      path: PORTFOLIO_API_PATH,
      name: 'portfolio',
      requestTag: PORTFOLIO_REQUEST_TAG,
      params: {
        address: patternParam('address', EVM_ADDRESS_PATTERN, 'a 0x-prefixed 40-hex-digit EVM address', (a) =>
          a.toLowerCase(),
        ),
      },
    },
    async ({ address }, { authModeHint }) => {
      if (authModeHint === 'anonymous') return { ok: false, error: anonymousNotAllowed() };

      const [holdings, netWorth]: [ApiSection<PortfolioHoldings>, ApiSection<NetWorth24h>] = await Promise.all([
        loadSection(
          () => client().get('/v1/wallet/detail', { address, fields: DETAIL_FIELDS.join(',') }),
          parseWalletDetail,
          'Wallet holdings',
        ),
        loadSection(() => client().get('/v1/wallet/net-worth', { address }), parseNetWorth, 'Wallet net worth'),
      ]);
      const failed = sectionsFailure([holdings, netWorth]);
      return failed ? { ok: false, error: failed } : { ok: true, data: { address, holdings, netWorth } };
    },
    { source: 'Surf wallet API', ...options },
  );
}
