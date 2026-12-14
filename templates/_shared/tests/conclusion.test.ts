import assert from 'node:assert/strict';
import test from 'node:test';
import { conclusion, describeChange, describeRangePosition, rangePosition } from '../src/lib/ui/conclusion.ts';

test('range position is measured from the low, clamped, and unknown for an empty range', () => {
  assert.equal(rangePosition(50, 0, 200), 0.25);
  assert.equal(rangePosition(-5, 0, 10), 0);
  assert.equal(rangePosition(15, 0, 10), 1);
  assert.equal(rangePosition(5, 5, 5), null);
  assert.equal(rangePosition(5, 10, 0), null);
  assert.equal(rangePosition(Number.NaN, 0, 10), null);
});

test('the position reads as words at the edges and a percentage in between', () => {
  assert.equal(describeRangePosition(0, '30-day'), 'at its 30-day low');
  assert.equal(describeRangePosition(0.199, '30-day'), 'in the bottom fifth of its 30-day range');
  assert.equal(describeRangePosition(0.2, '30-day'), '20% of the way up its 30-day range');
  assert.equal(describeRangePosition(0.62, '30-day'), '62% of the way up its 30-day range');
  assert.equal(describeRangePosition(0.8, '30-day'), 'in the top fifth of its 30-day range');
  assert.equal(describeRangePosition(1, '30-day'), 'at its 30-day high');
  assert.equal(describeRangePosition(null, '30-day'), null);
});

test('a change names its direction and one-decimal size; a rounding-zero change is flat', () => {
  assert.equal(describeChange(-30.333, '30 days'), 'down 30.3% over 30 days');
  assert.equal(describeChange(4.25, '24 hours'), 'up 4.3% over 24 hours');
  assert.equal(describeChange(0.04, '30 days'), 'flat over 30 days');
  assert.equal(describeChange(null, '30 days'), null);
});

test('a conclusion is a whole sentence or nothing', () => {
  assert.equal(conclusion(['down 1.0% over 30 days', 'at its 30-day low']), 'Down 1.0% over 30 days, at its 30-day low.');
  assert.equal(conclusion(['down 1.0% over 30 days', null]), null);
  assert.equal(conclusion([]), null);
});
