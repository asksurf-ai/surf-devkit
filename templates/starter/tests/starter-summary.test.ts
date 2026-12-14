import assert from 'node:assert/strict';
import test from 'node:test';
import { changeOver24h, describeSample, starterConclusion, summarizeSeries } from '../src/lib/starter-summary.ts';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 10, 14, 12);
// Hourly samples: a linear walk from `from` to `to` over `hours` hours.
const walk = (from: number, to: number, hours: number) =>
  Array.from({ length: hours + 1 }, (_, i) => ({ time: T0 + i * HOUR, price: from + ((to - from) * i) / hours }));

test('the summary finds open, the first high and low, and the latest sample', () => {
  const points = [
    { time: 1, price: 100 },
    { time: 2, price: 140 },
    { time: 3, price: 60 },
    { time: 4, price: 140 },
    { time: 5, price: 90 },
  ];
  const s = summarizeSeries(points);
  assert.deepEqual(s, { open: points[0], high: points[1], low: points[2], latest: points[4] });
  assert.equal(summarizeSeries([]), null);
});

test('the 24h change is measured from the sample 24 hours before the latest, not the first sample', () => {
  const points = walk(100, 148, 48); // +1 per hour
  const change = changeOver24h(points);
  assert.ok(change);
  assert.equal(change.from.time, T0 + 24 * HOUR);
  assert.equal(change.abs, 24);
  assert.equal(change.pct, (24 / 124) * 100);
});

test('no 24h change with less than a day of samples or a gap around the 24-hour mark', () => {
  assert.equal(changeOver24h(walk(100, 110, 20)), null);
  const gap = walk(100, 148, 48).filter((p) => p.time <= T0 + 18 * HOUR || p.time > T0 + 24 * HOUR);
  assert.equal(changeOver24h(gap), null);
  assert.equal(changeOver24h([]), null);
});

test('the conclusion states the window change and where the latest price sits in the range', () => {
  // Falls from 100 to a low of 40, recovers to 46: -54%, 10% of the way up 40–100.
  const points = [...walk(100, 40, 600), { time: T0 + 601 * HOUR, price: 46 }];
  assert.equal(
    starterConclusion({ points, changePct: -54, days: 30 }),
    'Down 54.0% over 30 days, in the bottom fifth of its 30-day range.',
  );
  const rising = walk(80, 100, 10);
  assert.equal(starterConclusion({ points: rising, changePct: 25, days: 30 }), 'Up 25.0% over 30 days, at its 30-day high.');
  const middle = [...walk(80, 120, 10), { time: T0 + 11 * HOUR, price: 110 }];
  assert.equal(
    starterConclusion({ points: middle, changePct: 37.5, days: 30 }),
    'Up 37.5% over 30 days, 75% of the way up its 30-day range.',
  );
});

test('no conclusion at all when the series cannot support one', () => {
  assert.equal(starterConclusion({ points: [{ time: T0, price: 100 }], changePct: null, days: 30 }), null);
  // A flat series has no range to place the price in.
  assert.equal(starterConclusion({ points: walk(100, 100, 5), changePct: 0, days: 30 }), null);
});

test('a hovered sample is described by what it is, else by its change since the open', () => {
  const points = [
    { time: 1, price: 100 },
    { time: 2, price: 150 },
    { time: 3, price: 50 },
    { time: 4, price: 90 },
  ];
  const s = summarizeSeries(points);
  assert.ok(s);
  assert.equal(describeSample(points[1]!, s, 30), '30-day high');
  assert.equal(describeSample(points[2]!, s, 30), '30-day low');
  assert.equal(describeSample(points[0]!, s, 30), '30-day open');
  assert.equal(describeSample(points[3]!, s, 30), '−10.00% since the 30-day open');
});
