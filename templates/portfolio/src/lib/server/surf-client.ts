import 'server-only';
import { createSurfClient } from '@surf-ai/sdk';
import { SURF_DEVKIT } from './surf-devkit.ts';
import { createPortfolioApi } from './portfolio-service.ts';

// The only module that imports @surf-ai/sdk. A client is created per request so
// edits to .env.local apply without a restart; the key never leaves the server.
export const portfolioApi = createPortfolioApi((options) => createSurfClient({ ...options, devkit: SURF_DEVKIT }));
