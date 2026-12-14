import 'server-only';
import type { StarterPriceData } from '../starter-types.ts';
import { PRICE_API_PATH, PRICE_REQUEST_TAG } from '../starter-types.ts';
import { invalidDataError, noDataError } from './api-errors.ts';
import { loadSection, sectionOutcome, type ApiOptions, type ParseResult } from './api-loader.ts';
import { createApiRoute } from './api-route.ts';

const SUBJECT = 'BTC price history';

/** The SDK's marketPrice() result: USD points, time in ms, ascending, positive prices. */
export function parsePriceSeries(series: unknown): ParseResult<StarterPriceData> {
  const points = (series as { points?: unknown } | null)?.points;
  const valid =
    Array.isArray(points) &&
    points.every(
      (point: { time?: unknown; price?: unknown } | null) =>
        Number.isFinite(point?.time) && typeof point?.price === 'number' && point.price > 0,
    );
  if (!valid) return { ok: false, error: invalidDataError(SUBJECT) };

  const first = points[0];
  const latest = points[points.length - 1];
  if (!first || !latest) return { ok: false, error: noDataError(SUBJECT) };

  return {
    ok: true,
    value: {
      symbol: 'BTC',
      days: 30,
      points,
      latestPrice: latest.price,
      latestTime: latest.time,
      changePct: points.length > 1 ? ((latest.price - first.price) / first.price) * 100 : null,
    },
  };
}

/** GET /api/price: BTC over 30 days, one SDK call per uncached request. */
export function createPriceApi(fetchBtcSeries: () => Promise<unknown>, options: ApiOptions = {}) {
  return createApiRoute(
    { path: PRICE_API_PATH, name: 'price', requestTag: PRICE_REQUEST_TAG, params: {} },
    async () => sectionOutcome(await loadSection(fetchBtcSeries, parsePriceSeries, SUBJECT)),
    { source: 'Surf market price API', ...options },
  );
}
