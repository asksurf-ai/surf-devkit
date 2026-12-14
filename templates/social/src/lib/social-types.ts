import type { ApiResponse, ApiSection } from './api-types.ts';

export const SOCIAL_API_PATH = '/api/social';
export const SOCIAL_REQUEST_TAG = 'social-ui';

export const SOCIAL_RANGES = ['24h', '7d'] as const;

export type SocialRange = (typeof SOCIAL_RANGES)[number];

/**
 * A trending project from the signal-score snapshot (/v1/heatscore/projects).
 * The SDK has no narrative ranking, so this list stands in for "hot narratives".
 */
export interface TrendingProject {
  rank: number | null;
  projectId: string | null;
  name: string | null;
  /** At least one of name and symbol is non-null. */
  symbol: string | null;
  heatScore: number | null;
  driver: string | null;
  state: string | null;
  /** Surf-generated English summary. */
  summary: string | null;
  priceUsd: number | null;
  priceChange24hPct: number | null;
  priceChange7dPct: number | null;
  dimensions: {
    social: number | null;
    flow: number | null;
    movement: number | null;
    derivative: number | null;
  };
  updatedAt: number | null;
}

/** Composite board of /v1/smart-money/kol/ranking. Not affected by `range`. */
export interface KolRow {
  rank: number;
  /** X handle without @, or "fomo:<handle>" for FOMO-only traders. */
  handle: string;
  name: string;
  verified: boolean;
  followers: number;
  smartFollowers: number;
  compositeScore: number | null;
  smartScore: number | null;
  influenceScore: number | null;
  pnl90dUsd: number | null;
  isSmart: boolean;
  isBigV: boolean;
  risks: string[];
}

export interface FearGreedPoint {
  time: number;
  /** Integer 0 (extreme fear) – 100 (extreme greed). */
  value: number;
}

/** BTC Fear & Greed Index. Not affected by `range`. */
export interface Sentiment {
  latest: FearGreedPoint & {
    classification: string;
    btcPriceUsd: number | null;
  };
  /** Last 30 days, ascending by time; includes the latest point. */
  history: FearGreedPoint[];
}

export interface SocialData {
  range: SocialRange;
  /** Descending by heat. May be empty. */
  trending: ApiSection<TrendingProject[]>;
  /** Ascending by rank. May be empty. */
  kols: ApiSection<KolRow[]>;
  sentiment: ApiSection<Sentiment>;
}

/** GET /api/social?range=24h|7d[&refresh=0|1] — range is required. */
export type SocialApiResponse = ApiResponse<SocialData>;
