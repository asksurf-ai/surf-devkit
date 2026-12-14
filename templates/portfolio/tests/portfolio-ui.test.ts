import assert from 'node:assert/strict';
import test from 'node:test';
import type { NetWorth24h, NetWorthPoint } from '../src/lib/portfolio-types.ts';
import type { PortfolioHoldings } from '../src/lib/portfolio-types.ts';
import { changeVsBaseline, formatBalance, heroReading, pickNetWorthHeadline } from '../src/lib/portfolio-ui.ts';
import { formatPrice } from '../src/lib/ui/format.ts';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 13, 8, 0);

function netWorth(points: NetWorthPoint[], baseline: NetWorthPoint | null): NetWorth24h {
  const latest = points[points.length - 1] ?? null;
  const changeUsd = latest && baseline ? latest.usdValue - baseline.usdValue : null;
  return {
    windowHours: 24,
    points,
    latestTime: latest?.time ?? null,
    endUsd: latest?.usdValue ?? null,
    baselineTime: baseline?.time ?? null,
    startUsd: baseline?.usdValue ?? null,
    changeUsd,
    changePct: changeUsd !== null && baseline && baseline.usdValue > 0 ? (changeUsd / baseline.usdValue) * 100 : null,
  };
}

test('hover change is measured from the 24h baseline sample, not the first plotted sample', () => {
  // History starts 6 h before the baseline; the first sample must not act as "24h start".
  const early = { time: T0 - 6 * HOUR, usdValue: 50 };
  const baseline = { time: T0, usdValue: 100 };
  const later = { time: T0 + 12 * HOUR, usdValue: 110 };
  const latest = { time: T0 + 24 * HOUR, usdValue: 120 };
  const data = netWorth([early, baseline, later, latest], baseline);

  assert.deepEqual(changeVsBaseline(data, later), { usd: 10, pct: 10 });
  assert.deepEqual(changeVsBaseline(data, early), { usd: -50, pct: -50 });
  assert.equal(changeVsBaseline(data, baseline), null);
});

test('no baseline gives no hover change; a zero baseline keeps the dollar change without a percentage', () => {
  const short = [
    { time: T0, usdValue: 100 },
    { time: T0 + 3 * HOUR, usdValue: 130 },
  ];
  assert.equal(changeVsBaseline(netWorth(short, null), short[1]!), null);

  const zero = { time: T0, usdValue: 0 };
  const latest = { time: T0 + 24 * HOUR, usdValue: 25 };
  assert.deepEqual(changeVsBaseline(netWorth([zero, latest], zero), latest), { usd: 25, pct: null });
});

test('the headline matches the 24h change and the curve end, with the detail total kept separate', () => {
  // vitalik.eth on 2026-12-14: the detail total and the newest history sample differed by ~$14k.
  const baseline = { time: T0, usdValue: 886_117.71 };
  const latest = { time: T0 + 24 * HOUR, usdValue: 859_752.47 };
  const history = netWorth([baseline, latest], baseline);
  const holdings: PortfolioHoldings = { totalUsd: 873_906.11, chains: [], tokens: [], tokensOmitted: 0, tokensOmittedUsd: 0, labels: null };

  const headline = pickNetWorthHeadline(holdings, history);
  assert.equal(headline.usd, latest.usdValue, 'headline is the curve end');
  assert.equal(headline.asOf, latest.time);
  assert.ok(Math.abs((headline.usd ?? 0) - (history.changeUsd ?? 0) - baseline.usdValue) < 1e-6, 'headline − change = baseline');
  assert.equal(headline.detailUsd, 873_906.11);

  // Without history the detail total is the headline.
  assert.deepEqual(pickNetWorthHeadline(holdings, null), { usd: 873_906.11, asOf: null, detailUsd: null });
});

test('an inspected sample shows its own value and time, not the latest sample time', () => {
  const baseline = { time: T0, usdValue: 100 };
  const midday = { time: T0 + 12 * HOUR, usdValue: 110 };
  const latest = { time: T0 + 24 * HOUR, usdValue: 120 };
  const headline = pickNetWorthHeadline(null, netWorth([baseline, midday, latest], baseline));

  assert.deepEqual(heroReading(headline, midday), { usd: 110, asOf: midday.time });
  assert.deepEqual(heroReading(headline, null), { usd: 120, asOf: latest.time });
});

test('tiny token prices keep their significant digits instead of rounding to $0.0000', () => {
  // The holdings table uses the shared formatPrice; these are the #5 cases.
  assert.equal(formatPrice(0.0035), '$0.0035');
  assert.equal(formatPrice(0.000123), '$0.000123');
  assert.equal(formatPrice(0.00000123456), '$0.0₅1235');
  assert.equal(formatPrice(1.5e-12), '$0.0₁₁15');
  assert.equal(formatPrice(1456.68), '$1,456.68');
  assert.equal(formatPrice(0), '$0.00');
});

test('huge balances are abbreviated and dust balances are not rounded to 0', () => {
  // Shared formatCompact: two decimals on abbreviations (30.00B, not #5's 30B).
  assert.equal(formatBalance('252414000000'), '252.41B');
  assert.equal(formatBalance('30002309255.97'), '30.00B');
  assert.equal(formatBalance('700008.53'), '700,008.53');
  assert.equal(formatBalance('0.000000012345'), '0.00000001235');
  // A meme supply past 1,000T (seen on 2026-12-14: 2.87e34) must not print as "2.874829175539028e+22T".
  assert.equal(formatBalance('28748291755390282000000000000000000'), '2.87e34');
  assert.equal(formatBalance('999999999999999'), '1000.00T');
  assert.equal(formatBalance(' '), '—');
  assert.equal(formatBalance('n/a'), 'n/a');
});
