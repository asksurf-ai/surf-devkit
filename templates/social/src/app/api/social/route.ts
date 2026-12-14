import 'server-only';
import { toResponse } from '@/lib/server/api-route.ts';
import { socialApi } from '@/lib/server/surf-client.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return toResponse(await socialApi.handle(request));
}
