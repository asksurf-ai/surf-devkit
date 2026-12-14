import 'server-only';
import {
  SCREENER_API_PATH,
  SCREENER_CATEGORIES,
  SCREENER_REQUEST_TAG,
  SCREENER_UNIVERSE_SIZE,
  type ScreenerCategory,
  type ScreenerData,
  type ScreenerRow,
} from '../screener-types.ts';
import { invalidDataError } from './api-errors.ts';
import { loadSection, sectionOutcome, type ApiOptions, type ParseResult } from './api-loader.ts';
import { createApiRoute, optionalEnumParam } from './api-route.ts';
import {
  finiteOrNull,
  isRecord,
  positiveOrNull,
  readDataArray,
  textOrNull,
  type SurfDataGetter,
} from './surf-data.ts';

export interface ScreenerParams {
  category: ScreenerCategory | null;
}

const SUBJECT = 'Token ranking';

/**
 * Upstream ranking rows report a missing price, market cap or 24h range as 0,
 * so a row is kept only when all of them are positive.
 * A 0 24h volume is real for tokens that barely trade (tokenized funds such as
 * BUIDL or USYC rank in the top 100 with volume_24h_usd 0), so it does not drop
 * the row; it becomes null because it cannot be told apart from a missing one.
 * A 0% 24h change is kept as 0: it cannot be told apart from a missing one.
 */
function readRow(raw: unknown): ScreenerRow | null {
  if (!isRecord(raw)) return null;
  const rank = typeof raw.rank === 'number' && Number.isSafeInteger(raw.rank) && raw.rank > 0 ? raw.rank : null;
  const symbol = textOrNull(raw.symbol, 32);
  const name = textOrNull(raw.name, 120);
  const priceUsd = positiveOrNull(raw.price_usd);
  const change24hPct = finiteOrNull(raw.change_24h_pct);
  const marketCapUsd = positiveOrNull(raw.market_cap_usd);
  const volume24hUsd = positiveOrNull(raw.volume_24h_usd);
  const high24hUsd = positiveOrNull(raw.high_24h);
  const low24hUsd = positiveOrNull(raw.low_24h);
  if (
    rank === null ||
    symbol === null ||
    name === null ||
    priceUsd === null ||
    change24hPct === null ||
    marketCapUsd === null ||
    high24hUsd === null ||
    low24hUsd === null
  ) {
    return null;
  }
  return {
    rank,
    symbol,
    name,
    priceUsd,
    change24hPct,
    marketCapUsd,
    volume24hUsd,
    high24hUsd,
    low24hUsd,
    fdvUsd: positiveOrNull(raw.fdv),
    circulatingSupply: positiveOrNull(raw.circulating_supply),
    maxSupply: positiveOrNull(raw.max_supply),
    projectId: textOrNull(raw.id, 64),
  };
}

export function parseRanking(body: unknown, category: ScreenerCategory | null): ParseResult<ScreenerData> {
  const items = readDataArray(body);
  if (items === null) return { ok: false, error: invalidDataError(SUBJECT) };
  const rows = items.flatMap((item) => readRow(item) ?? []).sort((a, b) => a.rank - b.rank);
  return { ok: true, value: { category, rows, droppedInvalidRows: items.length - rows.length } };
}

/** GET /api/screener[?category=…] — top 100 by market cap, one SDK call per uncached request. */
export function createScreenerApi(client: () => SurfDataGetter, options: ApiOptions = {}) {
  return createApiRoute<ScreenerParams, ScreenerData>(
    {
      path: SCREENER_API_PATH,
      name: 'screener',
      requestTag: SCREENER_REQUEST_TAG,
      params: { category: optionalEnumParam('category', SCREENER_CATEGORIES) },
    },
    async ({ category }) =>
      sectionOutcome(
        await loadSection(
          () =>
            client().get('/v1/market/ranking', {
              sort_by: 'market_cap',
              order: 'desc',
              limit: SCREENER_UNIVERSE_SIZE,
              offset: 0,
              ...(category ? { category } : {}),
            }),
          (body) => parseRanking(body, category),
          SUBJECT,
        ),
      ),
    { source: 'Surf market ranking API', ...options },
  );
}
