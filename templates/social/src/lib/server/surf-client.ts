import 'server-only';
import { createSurfClient } from '@surf-ai/sdk';
import { SURF_DEVKIT } from './surf-devkit.ts';
import { createSocialApi } from './social-service.ts';

// The only module that imports @surf-ai/sdk. A client is created per request so
// edits to .env.local apply without a restart; the key never leaves the server.
export const socialApi = createSocialApi(() => createSurfClient({ devkit: SURF_DEVKIT }));
