// Synthetic upstream data for the end-to-end test. Made-up prices, never real quotes.
// The upstream guard serves these bodies to the app; the test runner computes the same
// series to check what the API route and the page show.

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
export const SAMPLES = 720; // 30 days of hourly points
export const SYMBOLS = ['BTC', 'ETH'];

const BASE_PRICE = { BTC: 64_000, ETH: 3_200 };

// Latest full hour at or before `now`, so no sample lies in the future.
export function seriesEnd(now = Date.now()) {
  return Math.floor(now / HOUR_MS) * HOUR_MS;
}

const round2 = (n) => Math.round(n * 100) / 100;

// Oldest first: [{ time (ms), price }], SAMPLES points one hour apart, ending at endMs.
// Prices carry cents and move in both directions so formatting and tooltips are tested.
export function syntheticSeries(symbol, endMs) {
  const base = BASE_PRICE[symbol];
  if (!base) throw new Error(`no synthetic series for ${symbol}`);
  const points = [];
  for (let i = 0; i < SAMPLES; i += 1) {
    const wave = 0.04 * Math.sin(i / 37) + 0.015 * Math.sin(i / 5.3);
    points.push({ time: endMs - (SAMPLES - 1 - i) * HOUR_MS, price: round2(base * (1 + wave) + i * 0.37) });
  }
  return points;
}

// Number of samples the template shows for a timeframe: points no older than
// (latest - window). The 30D view shows the whole series.
export function samplesInWindow(points, timeframe) {
  if (timeframe === '30D') return points.length;
  const windowMs = { '24H': DAY_MS, '7D': 7 * DAY_MS }[timeframe];
  const cutoff = points.at(-1).time - windowMs;
  return points.filter((p) => p.time >= cutoff).length;
}

// The public API's market-price body: newest first, timestamps in seconds.
export function upstreamPriceBody(symbol, endMs) {
  const data = syntheticSeries(symbol, endMs)
    .reverse()
    .map((p) => ({ symbol, metric: 'price', value: p.price, timestamp: p.time / 1000 }));
  return { symbol, data };
}

// Error bodies in the public API's shape, for the failure scenarios.
export const UPSTREAM_ERRORS = {
  401: { error: { code: 'UNAUTHORIZED', message: 'Synthetic 401 from the e2e test.' } },
  402: { error: { code: 'FREE_QUOTA_EXHAUSTED', message: 'Synthetic 402 from the e2e test.' } },
};
