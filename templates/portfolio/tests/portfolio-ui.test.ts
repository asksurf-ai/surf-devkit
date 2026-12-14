import assert from 'node:assert/strict';
import test from 'node:test';
import type { NetWorth24h, NetWorthPoint } from '../src/lib/portfolio-types.ts';
import { changeVsBaseline, computeNetWorthGeometry } from '../src/lib/portfolio-ui.ts';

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
