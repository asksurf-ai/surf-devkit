// Compile-only check of index.d.ts against the template's usage. Not run.
import { createSurfClient, SurfError, SURF_DATA_PATHS, type PriceSeries, type SurfEnvelope } from '@surf-ai/sdk';

export async function GET(): Promise<{ status: number; body: PriceSeries | { error: string } }> {
  const client = createSurfClient();
  try {
    const series: PriceSeries = await client.marketPrice({ symbol: 'BTC', days: 30 });
    const first: number | undefined = series.points[0]?.time;
    void first;
    return { status: 200, body: series };
  } catch (err) {
    if (err instanceof SurfError) {
      const status: number = err.status;
      return { status, body: { error: err.code } };
    }
    throw err;
  }
}

export async function other() {
  const client = createSurfClient({ authMode: 'anonymous', timeoutMs: 5000 });
  const ranking = await client.get('/v1/market/ranking', { limit: 10, sort_by: 'market_cap' });
  const credits: number = ranking.meta.credits_used;
  const typed = await client.get<SurfEnvelope<Array<{ symbol: string }>>>('/v1/search/project', { q: 'surf' });
  const symbol: string | undefined = typed.data[0]?.symbol;
  const source: 'option' | 'env' | 'cli-keychain' | 'cli-config' | 'anonymous' = await client.authSource();
  const paths: readonly string[] = SURF_DATA_PATHS;
  return { credits, symbol, source, paths };
}

// A Dev Kit app passes the label its scaffolder wrote (an `as const` object).
const SURF_DEVKIT = { version: '0.1.0', template: 'market', agent: 'unknown' } as const;
export const devkitClient = createSurfClient({ devkit: SURF_DEVKIT });

// @ts-expect-error days outside the supported windows
createSurfClient().marketPrice({ symbol: 'BTC', days: 13 });
// @ts-expect-error unknown path
createSurfClient().get('/v1/web/fetch', { url: 'https://example.com' });
// @ts-expect-error auth material is not exposed
createSurfClient().apiKey;
