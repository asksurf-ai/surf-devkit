import type { ApiResponse, ApiSection } from './api-types.ts';

export const PORTFOLIO_API_PATH = '/api/portfolio';
export const PORTFOLIO_REQUEST_TAG = 'portfolio-ui';

/**
 * EVM only: the net-worth endpoint does not accept Solana addresses or ENS names.
 * Both wallet endpoints reject anonymous requests: SURF_API_KEY or a Surf CLI login is required.
 */
export const EVM_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

export interface ChainValue {
  chain: string;
  usdValue: number;
}

export interface TokenHolding {
  chain: string | null;
  symbol: string;
  name: string | null;
  tokenAddress: string;
  /** Decimal-adjusted balance, kept as the upstream string to avoid precision loss. */
  balance: string;
  priceUsd: number;
  usdValue: number;
  isVerified: boolean;
}

export interface WalletLabels {
  entityName: string | null;
  entityType: string | null;
  labels: string[];
}

/**
 * Each part is null when that upstream part failed, so "failed" and "empty"
 * never look the same. If balance, chains and tokens all fail, the whole
 * holdings section is an error instead.
 */
export interface PortfolioHoldings {
  /** Total EVM value in USD. Null when the balance part failed or was not returned. */
  totalUsd: number | null;
  /** Chains with a positive value, descending by usdValue, at most 20. Null when the chain breakdown failed; [] when the wallet holds nothing. */
  chains: ChainValue[] | null;
  /** Descending by usdValue, at most 50 (`rows=all`: at most 5,000). Null when the token list failed; [] when there are no tokens. Surf drops unverified (often spam) tokens upstream; isVerified is passed through. */
  tokens: TokenHolding[] | null;
  /** Valid token rows left out by the row limit (0 when tokens is null). */
  tokensOmitted: number;
  /** Sum of usdValue of the omitted rows (0 when none or tokens is null). */
  tokensOmittedUsd: number;
  /** Null when the upstream has no labels for the address (label lookups fail silently upstream). */
  labels: WalletLabels | null;
}

export interface NetWorthPoint {
  time: number;
  usdValue: number;
}

/**
 * Wallet value history and its change over the last 24 hours.
 * This is not realized/unrealized PnL: deposits and withdrawals move it too,
 * and no cost-basis data exists in the SDK.
 */
export interface NetWorth24h {
  windowHours: 24;
  /** Every sample the API returned, ascending by time. May be empty. The span and spacing come from upstream; plot by time. */
  points: NetWorthPoint[];
  /** Time and value of the newest sample; null when there are no samples. */
  latestTime: number | null;
  endUsd: number | null;
  /** The sample closest to 24 hours before the newest one (within 30 minutes); null when the history is shorter than that. */
  baselineTime: number | null;
  startUsd: number | null;
  /** endUsd - startUsd; null without a 24h baseline. */
  changeUsd: number | null;
  /** Null without a 24h baseline or when startUsd is 0. */
  changePct: number | null;
}

export interface PortfolioData {
  /** Lower-cased 0x address. */
  address: string;
  holdings: ApiSection<PortfolioHoldings>;
  netWorth: ApiSection<NetWorth24h>;
}

/** Token rows in a normal response; the rest are counted in tokensOmitted / tokensOmittedUsd. */
export const TOKEN_ROWS = 50;

/** Query value that lifts the token row limit from 50 to 5,000 (same cached upstream call). */
export const ALL_ROWS = 'all';

/** GET /api/portfolio?address=<0x + 40 hex>[&rows=all][&refresh=0|1] — address is required. */
export type PortfolioApiResponse = ApiResponse<PortfolioData>;
