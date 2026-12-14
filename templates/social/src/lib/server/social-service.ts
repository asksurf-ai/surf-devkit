import 'server-only';
import {
  SOCIAL_API_PATH,
  SOCIAL_RANGES,
  SOCIAL_REQUEST_TAG,
  type FearGreedPoint,
  type KolRow,
  type Sentiment,
  type SocialData,
  type SocialRange,
  type TrendingProject,
} from '../social-types.ts';
import { invalidDataError, noDataError } from './api-errors.ts';
import { loadSection, sectionsFailure, type ApiOptions, type ParseResult } from './api-loader.ts';
import { createApiRoute, enumParam } from './api-route.ts';
import {
  finiteOrNull,
  isRecord,
  nonNegativeOrNull,
  positiveOrNull,
  readDataArray,
  secondsToMs,
  textList,
  textOrNull,
  type SurfDataGetter,
} from './surf-data.ts';

export interface SocialParams {
  range: SocialRange;
}

export const TRENDING_LIMIT = 20;
export const KOL_LIMIT = 20;
export const SENTIMENT_DAYS = 30;
const DAY_MS = 86_400_000;

function readTrending(raw: unknown): TrendingProject | null {
  if (!isRecord(raw)) return null;
  const name = textOrNull(raw.name, 120);
  const symbol = textOrNull(raw.symbol, 32);
  if (name === null && symbol === null) return null;
  const state = isRecord(raw.core_state) ? raw.core_state : {};
  const dims = isRecord(raw.heat_dimensions) ? raw.heat_dimensions : {};
  const change = isRecord(raw.price_change_percent) ? raw.price_change_percent : {};
  const summary = isRecord(raw.ai_summary) ? raw.ai_summary.en : null;
  const rank = typeof raw.rank === 'number' && Number.isSafeInteger(raw.rank) && raw.rank > 0 ? raw.rank : null;
  return {
    rank,
    projectId: textOrNull(raw.project_id, 64),
    name,
    symbol,
    // `score` is the display value; `heat_score` the raw signal score.
    heatScore: finiteOrNull(raw.score) ?? finiteOrNull(raw.heat_score),
    driver: textOrNull(raw.driver, 80) ?? textOrNull(state.driver, 80),
    state: textOrNull(state.state, 80),
    summary: textOrNull(summary, 1_000),
    priceUsd: positiveOrNull(raw.price),
    priceChange24hPct: finiteOrNull(change['24h']),
    priceChange7dPct: finiteOrNull(change['7d']),
    dimensions: {
      social: finiteOrNull(dims.social),
      flow: finiteOrNull(dims.flow),
      movement: finiteOrNull(dims.movement),
      derivative: finiteOrNull(dims.derivative),
    },
    updatedAt: secondsToMs(raw.updated_at),
  };
}

/** /v1/heatscore/projects: a ranked snapshot (already ordered by rank, then score). */
export function parseTrending(body: unknown): ParseResult<TrendingProject[]> {
  const items = readDataArray(body);
  if (items === null) return { ok: false, error: invalidDataError('Trending projects') };
  return { ok: true, value: items.flatMap((raw) => readTrending(raw) ?? []) };
}

function readKol(raw: unknown): KolRow | null {
  if (!isRecord(raw)) return null;
  const rank = typeof raw.rank === 'number' && Number.isSafeInteger(raw.rank) && raw.rank > 0 ? raw.rank : null;
  const handle = textOrNull(raw.handle, 80);
  const followers = nonNegativeOrNull(raw.followers_count);
  const smartFollowers = nonNegativeOrNull(raw.smart_followers_count);
  if (rank === null || handle === null || followers === null || smartFollowers === null) return null;
  const scores = isRecord(raw.scores) ? raw.scores : {};
  return {
    rank,
    handle,
    name: textOrNull(raw.name, 120) ?? handle,
    verified: raw.verified === true,
    followers,
    smartFollowers,
    compositeScore: finiteOrNull(scores.composite),
    smartScore: finiteOrNull(scores.smart),
    influenceScore: finiteOrNull(scores.influence),
    pnl90dUsd: finiteOrNull(raw.pnl_90d_usd),
    isSmart: raw.is_smart === true,
    isBigV: raw.is_bigv === true,
    risks: textList(raw.risks, 10, 80),
  };
}

/** /v1/smart-money/kol/ranking, composite board. */
export function parseKols(body: unknown): ParseResult<KolRow[]> {
  const items = readDataArray(body);
  if (items === null) return { ok: false, error: invalidDataError('KOL ranking') };
  return { ok: true, value: items.flatMap((raw) => readKol(raw) ?? []).sort((a, b) => a.rank - b.rank) };
}

/** /v1/market/fear-greed: newest first upstream; timestamps are Unix seconds. */
export function parseSentiment(body: unknown): ParseResult<Sentiment> {
  const items = readDataArray(body);
  if (items === null) return { ok: false, error: invalidDataError('Fear & Greed Index') };

  const valid = items
    .flatMap((raw) => {
      if (!isRecord(raw)) return [];
      const time = secondsToMs(raw.timestamp);
      const value = raw.value;
      const classification = textOrNull(raw.classification, 40);
      if (time === null || classification === null) return [];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) return [];
      return [{ time, value, classification, btcPriceUsd: positiveOrNull(raw.price) }];
    })
    .sort((a, b) => a.time - b.time)
    .filter((point, i, all) => i === 0 || point.time !== all[i - 1]?.time);

  const latest = valid[valid.length - 1];
  if (!latest) return { ok: false, error: noDataError('Fear & Greed Index') };
  const history: FearGreedPoint[] = valid.map(({ time, value }) => ({ time, value }));
  return { ok: true, value: { latest, history } };
}

function utcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** GET /api/social?range=24h|7d — three SDK calls per uncached request. */
export function createSocialApi(client: () => SurfDataGetter, options: ApiOptions = {}) {
  const now = options.now ?? (() => Date.now());
  return createApiRoute<SocialParams, SocialData>(
    {
      path: SOCIAL_API_PATH,
      name: 'social',
      requestTag: SOCIAL_REQUEST_TAG,
      params: { range: enumParam('range', SOCIAL_RANGES) },
    },
    async ({ range }) => {
      const [trending, kols, sentiment] = await Promise.all([
        loadSection(
          () => client().get('/v1/heatscore/projects', { time_range: range, limit: TRENDING_LIMIT, offset: 0 }),
          parseTrending,
          'Trending projects',
        ),
        loadSection(
          () => client().get('/v1/smart-money/kol/ranking', { type: 'composite', limit: KOL_LIMIT, offset: 0 }),
          parseKols,
          'KOL ranking',
        ),
        loadSection(
          () => client().get('/v1/market/fear-greed', { from: utcDate(now() - SENTIMENT_DAYS * DAY_MS) }),
          parseSentiment,
          'Fear & Greed Index',
        ),
      ]);
      const failed = sectionsFailure([trending, kols, sentiment]);
      return failed ? { ok: false, error: failed } : { ok: true, data: { range, trending, kols, sentiment } };
    },
    { source: 'Surf signal, smart money and market APIs', ...options },
  );
}
