import type { ApiResponse } from './api-types.ts';

export const PRICE_API_PATH = '/api/price';
export const PRICE_REQUEST_TAG = 'price-ui';

export interface PricePoint {
  time: number;
  /** USD. Finite and positive. */
  price: number;
}

export interface StarterPriceData {
  symbol: 'BTC';
  days: 30;
  /** Never empty (an empty series is a NO_DATA error). Strictly ascending by time. */
  points: PricePoint[];
  latestPrice: number;
  latestTime: number;
  /** (latest - first) / first * 100. Null when the series has a single point. */
  changePct: number | null;
}

/** GET /api/price[?refresh=0|1] */
export type PriceApiResponse = ApiResponse<StarterPriceData>;
