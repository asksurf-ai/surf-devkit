import type { ApiResponse } from './api-types.ts';

export const SCREENER_API_PATH = '/api/screener';
export const SCREENER_REQUEST_TAG = 'screener-ui';

/** Upstream category filter values for /v1/market/ranking. */
export const SCREENER_CATEGORIES = [
  'MEME',
  'AI',
  'AI_AGENTS',
  'L1',
  'L2',
  'DEFI',
  'GAMING',
  'STABLECOIN',
  'RWA',
  'DEPIN',
  'SOL_ECO',
  'BASE_ECO',
  'LST',
] as const;

export type ScreenerCategory = (typeof SCREENER_CATEGORIES)[number];

/** The server always loads the top 100 by market cap; all other filtering and sorting is client-side. */
export const SCREENER_UNIVERSE_SIZE = 100;

export interface ScreenerRow {
  /** Upstream rank by market cap within the requested category. */
  rank: number;
  symbol: string;
  name: string;
  priceUsd: number;
  change24hPct: number;
  marketCapUsd: number;
  /** Null when upstream reports 0: no trading in 24h, or no data. */
  volume24hUsd: number | null;
  high24hUsd: number;
  low24hUsd: number;
  fdvUsd: number | null;
  circulatingSupply: number | null;
  maxSupply: number | null;
  /** Null when Surf has no project metadata for the token. */
  projectId: string | null;
}

export interface ScreenerData {
  /** Null means no category filter. */
  category: ScreenerCategory | null;
  /** Ascending by rank. May be empty (show the empty state, not an error). */
  rows: ScreenerRow[];
  /** Rows dropped because rank, name, price, market cap or 24h range was missing. */
  droppedInvalidRows: number;
}

/** GET /api/screener[?category=<ScreenerCategory>][&refresh=0|1] */
export type ScreenerApiResponse = ApiResponse<ScreenerData>;
