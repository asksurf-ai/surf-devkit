import 'server-only';
import { createSurfClient } from '@surf-ai/sdk';
import { createScreenerApi } from './screener-service.ts';

// The only module that imports @surf-ai/sdk. A client is created per request so
// edits to .env.local apply without a restart; the key never leaves the server.
export const screenerApi = createScreenerApi(() => createSurfClient());
