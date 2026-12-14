import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evenTimeTicks,
  extremeIndices,
  linePath,
  linearScale,
  nearestIndex,
  nextActiveIndex,
  niceTicks,
  paddedExtent,
} from '../src/lib/ui/chart-scale.ts';

test('a scale maps the domain ends onto the range ends, inverted for SVG y', () => {
  const y = linearScale(100, 200, 300, 20);
  assert.equal(y(100), 300);
  assert.equal(y(200), 20);
  assert.equal(y(150), 160);
  assert.equal(linearScale(5, 5, 0, 100)(5), 50);
});

test('the padded extent leaves room on both sides and survives a flat series', () => {
  assert.deepEqual(paddedExtent([10, 20], 0.1), [9, 21]);
  const [lo, hi] = paddedExtent([50, 50]) ?? [0, 0];
  assert.ok(lo < 50 && hi > 50);
  assert.equal(paddedExtent([]), null);
  assert.deepEqual(paddedExtent([Number.NaN, 4, 8], 0), [4, 8]);
});

test('nice ticks are round, inside the domain and free of float drift', () => {
  assert.deepEqual(niceTicks(40_832, 67_322, 6), [45_000, 50_000, 55_000, 60_000, 65_000]);
  assert.deepEqual(niceTicks(40_832, 67_322, 5), [50_000, 60_000]);
  assert.deepEqual(niceTicks(0.1, 0.5, 4), [0.1, 0.2, 0.3, 0.4, 0.5]);
  assert.deepEqual(niceTicks(5, 5, 4), []);
});

test('time ticks include both ends; one tick for a single instant', () => {
  assert.deepEqual(evenTimeTicks(0, 100, 3), [0, 50, 100]);
  assert.deepEqual(evenTimeTicks(7, 7, 3), [7]);
});

test('the nearest sample is chosen by time, ties going to the earlier one', () => {
  const times = [0, 10, 20, 40];
  assert.equal(nearestIndex(times, -5), 0);
  assert.equal(nearestIndex(times, 14), 1);
  assert.equal(nearestIndex(times, 16), 2);
  assert.equal(nearestIndex(times, 30), 2);
  assert.equal(nearestIndex(times, 99), 3);
  assert.equal(nearestIndex([], 1), -1);
});

test('extremes are the first highest and the first lowest sample', () => {
  assert.deepEqual(extremeIndices([3, 9, 1, 9, 1]), { high: 1, low: 2 });
  assert.equal(extremeIndices([]), null);
});

test('a line path needs two points', () => {
  assert.equal(linePath([0, 10], [5, 6]), 'M0.0,5.0 L10.0,6.0');
  assert.equal(linePath([0], [5]), '');
});

test('arrow keys step through samples and start from the nearest end', () => {
  assert.equal(nextActiveIndex(null, 'ArrowLeft', 5), 4);
  assert.equal(nextActiveIndex(null, 'ArrowRight', 5), 0);
  assert.equal(nextActiveIndex(2, 'ArrowLeft', 5), 1);
  assert.equal(nextActiveIndex(0, 'ArrowLeft', 5), 0);
  assert.equal(nextActiveIndex(4, 'ArrowRight', 5), 4);
  assert.equal(nextActiveIndex(2, 'Home', 5), 0);
  assert.equal(nextActiveIndex(2, 'End', 5), 4);
  assert.equal(nextActiveIndex(2, 'Escape', 5), null);
  assert.equal(nextActiveIndex(2, 'a', 5), undefined);
  assert.equal(nextActiveIndex(null, 'ArrowLeft', 0), undefined);
});
