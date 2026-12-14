import 'server-only';
import { createSurfClient } from '@surf-ai/sdk';
import {
  createMarketService,
  MARKET_HISTORY_DAYS,
  type MarketPriceFetcher,
} from './market-service.ts';

const surfFetcher: MarketPriceFetcher = async ({ symbol, days }) => {
  const client = createSurfClient();
  return client.marketPrice({ symbol, days: days ?? MARKET_HISTORY_DAYS });
};

const defaultMarketService = createMarketService({
  fetcher: surfFetcher,
});

export function getMarketSnapshot(params?: { forceRefresh?: boolean }) {
  return defaultMarketService.getSnapshot(params);
}
