import type { ApiResponse, ApiSection } from './api-types.ts';

export const RESEARCH_API_PATH = '/api/research';
export const RESEARCH_REQUEST_TAG = 'research-ui';

/** Trimmed project name or ticker: 1–48 chars, ASCII letters/digits first, then letters, digits, space . _ - */
export const RESEARCH_QUERY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/;

/** Every field is null when the upstream has no value; 0 is a real reported zero. */
export interface TokenFundamentals {
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  change7dPct: number | null;
  change30dPct: number | null;
  circulatingSupply: number | null;
  totalSupply: number | null;
  allTimeHighUsd: number | null;
  allTimeHighTime: number | null;
  allTimeLowUsd: number | null;
  allTimeLowTime: number | null;
}

export interface FundingRound {
  roundName: string;
  amountUsd: number | null;
  valuationUsd: number | null;
  /** ISO 8601 date string as reported upstream. */
  date: string | null;
  /** Null when the upstream lists no investors for the round (unknown, not zero). */
  investorCount: number | null;
}

export interface ResearchProject {
  id: string;
  name: string;
  slug: string | null;
  symbol: string | null;
  description: string | null;
  /**
   * Chains where the project's token has a listed contract (`overview.chains`
   * upstream), including third-party wrapped tokens. Not the project's native
   * chain: Bitcoin lists only Solana (a wrapped BTC token there).
   */
  chains: string[];
  tags: string[];
  exchanges: string[];
  xHandle: string | null;
  /** Null when unknown: upstream sends 0 when it has no follower count. */
  xFollowers: number | null;
  /** "pre" | "upcoming" | "post" upstream; null when unknown. */
  tgeStatus: string | null;
  token: TokenFundamentals | null;
  totalRaiseUsd: number | null;
  fundingRounds: FundingRound[];
}

export interface ReportSource {
  /** http(s) URL only; shown as text, never fetched by the app. */
  url: string;
  host: string;
}

/** One Surf-generated analysis item (from /v1/project/ai-news). Not generated locally. */
export interface ResearchReportItem {
  id: string;
  /** Upstream signal type, e.g. "price_analysis" or "funding". */
  signalType: string;
  title: string;
  subtitle: string | null;
  tldr: string[];
  publishedAt: number;
  sources: ReportSource[];
}

export interface ResearchReport {
  generatedBy: 'Surf';
  lang: 'en';
  /** Newest first. May be empty. */
  items: ResearchReportItem[];
}

export interface ResearchData {
  /** Trimmed query as accepted by the server. */
  query: string;
  project: ResearchProject;
  report: ApiSection<ResearchReport>;
}

/**
 * GET /api/research?q=<name>[&refresh=0|1] — q is required. An unknown project is a
 * top-level NOT_FOUND (404) failure; the report is looked up by the resolved project id.
 */
export type ResearchApiResponse = ApiResponse<ResearchData>;
