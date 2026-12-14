// Pure helpers for the portfolio page. Number and time formatting comes from
// the shared src/lib/ui/format.ts; what lives here is specific to wallets.

import type { SafeApiError } from './api-types.ts';
import type { NetWorth24h, NetWorthPoint, PortfolioHoldings } from './portfolio-types.ts';
import { MISSING, formatCompact } from './ui/format.ts';

/** From here a balance is written in scientific notation: "1000.00T" is the last abbreviation. */
const SCIENTIFIC_FROM = 1e15;

/**
 * A token balance (a decimal string from the API). Abbreviated from one
 * million (`30.00B`, the shared formatCompact), dust keeps 4 significant
 * digits, and meme-token supplies past a thousand trillion read `2.87e34`
 * instead of a 30-digit number. A string that is not a number is shown as sent.
 */
export function formatBalance(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return MISSING;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return trimmed;
  if (Math.abs(num) >= SCIENTIFIC_FROM) return num.toExponential(2).replace('e+', 'e');
  return formatCompact(num);
}

const CHAIN_NAMES: Readonly<Record<string, string>> = {
  ethereum: 'Ethereum',
  bsc: 'BSC',
  base: 'Base',
  arbitrum: 'Arbitrum',
  optimism: 'Optimism',
  polygon: 'Polygon',
  avalanche: 'Avalanche',
  zora: 'Zora',
  manta: 'Manta',
  linea: 'Linea',
  scroll: 'Scroll',
  zksync: 'zkSync',
  blast: 'Blast',
  gnosis: 'Gnosis',
  fantom: 'Fantom',
  celo: 'Celo',
};

/** Display name of a chain id from the API ("bsc" → "BSC"); unknown ids are capitalised. */
export function chainLabel(chain: string | null): string {
  if (!chain) return MISSING;
  return CHAIN_NAMES[chain.toLowerCase()] ?? `${chain.charAt(0).toUpperCase()}${chain.slice(1)}`;
}

export interface NetWorthHeadline {
  /** The big number on the card. */
  usd: number | null;
  /** Time of `usd` when it comes from the net-worth history; null for the detail total. */
  asOf: number | null;
  /** The /v1/wallet/detail total when the headline is the history value instead. */
  detailUsd: number | null;
}

/**
 * The two wallet endpoints are separate snapshots: /v1/wallet/detail carries
 * no timestamp, and on 2026-12-14 its total and the newest net-worth sample
 * differed by ~$14k (each was the stale one at some point). The 24h change and
 * the curve both come from the history, so the headline uses the history's
 * latest sample too and the three numbers agree; the detail total is shown
 * beside it, labelled as a separate snapshot.
 */
export function pickNetWorthHeadline(
  holdings: PortfolioHoldings | null,
  netWorth: NetWorth24h | null,
): NetWorthHeadline {
  const detailUsd = holdings?.totalUsd ?? null;
  if (netWorth?.endUsd != null) {
    return { usd: netWorth.endUsd, asOf: netWorth.latestTime, detailUsd };
  }
  return { usd: detailUsd, asOf: null, detailUsd: null };
}

/**
 * The card's big number and its "as of" time: the inspected (hovered or
 * keyboard-selected) sample when there is one, else the headline. Both come
 * from the same point so the label never names another sample's time.
 */
export function heroReading(
  headline: NetWorthHeadline,
  inspected: NetWorthPoint | null,
): { usd: number | null; asOf: number | null } {
  return inspected ? { usd: inspected.usdValue, asOf: inspected.time } : { usd: headline.usd, asOf: headline.asOf };
}

export function shortenAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * Change of one sample against the 24h baseline sample, or null when there is
 * no baseline (history shorter than 24 h) or the sample is the baseline itself.
 * The percentage is null when the baseline value is 0.
 */
export function changeVsBaseline(
  netWorth: NetWorth24h,
  point: NetWorthPoint,
): { usd: number; pct: number | null } | null {
  if (netWorth.baselineTime === null || netWorth.startUsd === null) return null;
  if (point.time === netWorth.baselineTime) return null;
  const usd = point.usdValue - netWorth.startUsd;
  return { usd, pct: netWorth.startUsd > 0 ? (usd / netWorth.startUsd) * 100 : null };
}

export function isSafeApiError(value: unknown): value is SafeApiError {
  if (value === null || typeof value !== 'object') return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c.code === 'string' &&
    typeof c.status === 'number' &&
    typeof c.title === 'string' &&
    typeof c.message === 'string' &&
    typeof c.hint === 'string' &&
    typeof c.retryable === 'boolean'
  );
}

export function createPortfolioNetworkError(): SafeApiError {
  return {
    code: 'UPSTREAM_UNAVAILABLE',
    status: 503,
    title: 'Local portfolio endpoint unreachable',
    message: 'Could not reach GET /api/portfolio on this loopback instance.',
    hint: 'Verify the local Next.js server is running on 127.0.0.1 and click Retry.',
    retryable: true,
    autoRetry: false,
  };
}

export function createPortfolioHttpError(status: number): SafeApiError {
  const code =
    status === 400
      ? 'BAD_REQUEST'
      : status === 401
        ? 'UNAUTHORIZED'
        : status === 402
          ? 'QUOTA_EXCEEDED'
          : status === 403
            ? 'FORBIDDEN'
            : status === 404
              ? 'NOT_FOUND'
              : status === 429
                ? 'RATE_LIMITED'
                : 'UPSTREAM_UNAVAILABLE';
  return {
    code,
    status,
    title: `Portfolio request failed (HTTP ${status})`,
    message: 'The local /api/portfolio route returned an unexpected error.',
    hint: 'Check the EVM address format or retry manually once resolved.',
    retryable: status === 429 || status >= 500,
    autoRetry: false,
  };
}
