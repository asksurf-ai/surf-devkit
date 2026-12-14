import 'server-only';
import { createSurfClient } from '@surf-ai/sdk';
import { SURF_DEVKIT } from './surf-devkit.ts';
import { createPriceApi } from './price-service.ts';

// The only module that imports @surf-ai/sdk. A client is created per request so
// edits to .env.local apply without a restart; the key never leaves the server.
export const priceApi = createPriceApi(() =>
  createSurfClient({ devkit: SURF_DEVKIT }).marketPrice({ symbol: 'BTC', days: 30 }),
);
