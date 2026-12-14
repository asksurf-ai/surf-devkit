import assert from 'node:assert/strict';
import test from 'node:test';
import type { NetWorth24h, NetWorthPoint } from '../src/lib/portfolio-types.ts';
import type { PortfolioHoldings } from '../src/lib/portfolio-types.ts';
import {
  changeVsBaseline,
  computeNetWorthGeometry,
  formatBalanceString,
  formatTokenPrice,
  heroReading,
  pickNetWorthHeadline,
} from '../src/lib/portfolio-ui.ts';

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

test('the curve is plotted by time and its end labels are the real first and last sample times', () => {
  // Uneven spacing: a 20 h gap then 1 h, spanning 21 h rather than exactly 24 h.
  const points = [
    { time: T0, usdValue: 10 },
    { time: T0 + 20 * HOUR, usdValue: 12 },
    { time: T0 + 21 * HOUR, usdValue: 11 },
  ];
  const geometry = computeNetWorthGeometry(points, 600, 220);
  assert.ok(geometry);
  const [a, b, c] = geometry.coords;
  assert.ok(a && b && c);
  const plotW = geometry.plotRight - geometry.plotLeft;
  assert.ok(Math.abs((b.x - a.x) / plotW - 20 / 21) < 1e-9);
  assert.equal(geometry.xTicks[0]?.time, T0);
  assert.equal(geometry.xTicks[geometry.xTicks.length - 1]?.time, T0 + 21 * HOUR);
});

test('a narrow chart drops the middle time label instead of overlapping the end labels', () => {
  const points = [
    { time: T0, usdValue: 10 },
    { time: T0 + 24 * HOUR, usdValue: 12 },
  ];
  assert.equal(computeNetWorthGeometry(points, 260, 220)?.xTicks.length, 2);
  assert.equal(computeNetWorthGeometry(points, 700, 220)?.xTicks.length, 3);
});

test('the headline matches the 24h change and the curve end, with the detail total kept separate', () => {
  // vitalik.eth on 2026-12-14: the detail total and the newest history sample differed by ~$14k.
  const baseline = { time: T0, usdValue: 886_117.71 };
  const latest = { time: T0 + 24 * HOUR, usdValue: 859_752.47 };
  const history = netWorth([baseline, latest], baseline);
  const holdings: PortfolioHoldings = { totalUsd: 873_906.11, chains: [], tokens: [], tokensOmitted: 0, labels: null };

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
  assert.equal(formatTokenPrice(0.0035), '$0.0035');
  assert.equal(formatTokenPrice(0.000123), '$0.000123');
  assert.equal(formatTokenPrice(0.00000123456), '$0.0₅1235');
  assert.equal(formatTokenPrice(1.5e-12), '$0.0₁₁15');
  assert.equal(formatTokenPrice(1456.68), '$1,456.68');
  assert.equal(formatTokenPrice(0), '$0.00');
});

test('huge balances are abbreviated and dust balances are not rounded to 0', () => {
  assert.equal(formatBalanceString('252414000000'), '252.41B');
  assert.equal(formatBalanceString('30002309255.97'), '30B');
  assert.equal(formatBalanceString('700008.53'), '700,008.53');
  assert.equal(formatBalanceString('0.000000012345'), '0.00000001235');
});
