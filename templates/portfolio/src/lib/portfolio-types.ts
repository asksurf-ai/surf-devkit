import type { ApiResponse, ApiSection } from './api-types.ts';

export const PORTFOLIO_API_PATH = '/api/portfolio';
export const PORTFOLIO_REQUEST_TAG = 'portfolio-ui';

/** EVM only: the net-worth endpoint does not accept Solana addresses or ENS names. */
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

export interface PortfolioHoldings {
  /** Null when the upstream balance sub-resource failed or was absent. */
  totalUsd: number | null;
  /** Descending by usdValue. */
  chains: ChainValue[];
  /** Descending by usdValue. May be empty. */
  tokens: TokenHolding[];
  labels: WalletLabels | null;
  /** Upstream sub-resources that failed (field names only, e.g. "labels"). */
  partialFieldErrors: string[];
}

export interface NetWorthPoint {
  time: number;
  usdValue: number;
}

/**
 * Change in total wallet value over the last 24 hours (~5-minute samples).
 * This is not realized/unrealized PnL: deposits and withdrawals move it too,
 * and no cost-basis data exists in the SDK.
 */
export interface NetWorth24h {
  windowHours: 24;
  /** Ascending by time. May be empty. */
  points: NetWorthPoint[];
  startUsd: number | null;
  endUsd: number | null;
  changeUsd: number | null;
  /** Null when startUsd is null or 0. */
  changePct: number | null;
}

export interface PortfolioData {
  /** Lower-cased 0x address. */
  address: string;
  holdings: ApiSection<PortfolioHoldings>;
  netWorth: ApiSection<NetWorth24h>;
}

/** GET /api/portfolio?address=<0x + 40 hex>[&refresh=0|1] — address is required. */
export type PortfolioApiResponse = ApiResponse<PortfolioData>;
