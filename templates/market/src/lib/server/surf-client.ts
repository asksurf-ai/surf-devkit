import 'server-only';
import { createSurfClient } from '@surf-ai/sdk';
import { SURF_DEVKIT } from './surf-devkit.ts';
import { createKlinesApi } from './klines-service.ts';
import {
  createMarketService,
  MARKET_HISTORY_DAYS,
  type MarketPriceFetcher,
} from './market-service.ts';

const surfFetcher: MarketPriceFetcher = async ({ symbol, days }) => {
  const client = createSurfClient({ devkit: SURF_DEVKIT });
  return client.marketPrice({ symbol, days: days ?? MARKET_HISTORY_DAYS });
};

const defaultMarketService = createMarketService({
  fetcher: surfFetcher,
});

export function getMarketSnapshot(params?: { forceRefresh?: boolean }) {
  return defaultMarketService.getSnapshot(params);
}

/** GET /api/klines. A client is created per request, like the market fetcher above. */
export const klinesApi = createKlinesApi(() => createSurfClient({ devkit: SURF_DEVKIT }));
