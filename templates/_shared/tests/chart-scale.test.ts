import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chartLayout,
  estimateAxisWidth,
  evenTimeTicks,
  extremeLabelY,
  extremeIndices,
  linePath,
  linearScale,
  nearestIndex,
  nextActiveIndex,
  niceTicks,
  paddedExtent,
  placeTooltip,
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
  // A lower bound that is a multiple of the step plus float error keeps that tick.
  assert.deepEqual(niceTicks(0.1 * 3, 0.5, 2), [0.3, 0.4, 0.5]);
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
  // An index left over from a longer series is pulled back in range first.
  assert.equal(nextActiveIndex(9, 'ArrowLeft', 5), 3);
  assert.equal(nextActiveIndex(9, 'ArrowRight', 5), 4);
});

const BASE = { width: 800, height: 300, compact: false, yAxisWidth: 60, bottomReserve: 0, xInset: 0, samples: 100 } as const;

test('a bottom reserve keeps values above a free band that children can fill', () => {
  const plain = chartLayout(BASE);
  assert.deepEqual(plain.plot, { left: 20, right: 740, top: 20, bottom: 270 });
  assert.deepEqual(plain.valuePlot, plain.plot);

  const withVolume = chartLayout({ ...BASE, bottomReserve: 60 });
  assert.deepEqual(withVolume.plot, plain.plot, 'the whole plot is still handed to children');
  assert.equal(withVolume.valuePlot.bottom, 270 - 60 - 10);
  // Draw volume bars the way a market chart would: inside [valuePlot.bottom + 10, plot.bottom].
  const bandTop = withVolume.valuePlot.bottom + 10;
  const barHeight = (share: number) => (withVolume.plot.bottom - bandTop) * share;
  assert.equal(barHeight(1), 60);
  assert.ok(withVolume.plot.bottom - barHeight(1) >= withVolume.valuePlot.bottom);
});

test('half-sample inset leaves room for the first and last candle body', () => {
  const layout = chartLayout({ ...BASE, xInset: 'half-sample', samples: 180 });
  assert.equal(layout.slot, 720 / 180);
  assert.deepEqual(layout.xRange, [20 + 2, 740 - 2]);
  const body = layout.slot * 0.62;
  assert.ok(layout.xRange[0] - body / 2 >= layout.plot.left);
  assert.ok(layout.xRange[1] + body / 2 <= layout.plot.right);
  assert.deepEqual(chartLayout({ ...BASE, xInset: 12 }).xRange, [32, 728]);
});

test('the value axis is as wide as its longest label', () => {
  assert.equal(estimateAxisWidth(['65,000', '60,000']), 56);
  assert.ok(estimateAxisWidth(['$859,752', '$850,000']) > estimateAxisWidth(['65,000']));
  assert.ok(estimateAxisWidth(['$0.0₅1547']) >= 9 * 6.6 + 16);
  assert.equal(estimateAxisWidth([]), 44);
});

test('a tooltip stays inside the chart on a 390 px phone, wherever the point is', () => {
  const box = { width: 366, height: 220 };
  const tip = { width: 170, height: 64 };
  for (const x of [10, 120, 183, 250, 360]) {
    for (const y of [5, 110, 215]) {
      const { left, top } = placeTooltip({ x, y }, tip, box);
      assert.ok(left >= 8 && left + tip.width <= box.width - 8, `x=${x}: left ${left}`);
      assert.ok(top >= 8 && top + tip.height <= box.height - 8, `y=${y}: top ${top}`);
    }
  }
  // Wide chart: beside the point, on the side with room.
  assert.deepEqual(placeTooltip({ x: 100, y: 100 }, tip, { width: 1200, height: 280 }), { left: 114, top: 68 });
  assert.deepEqual(placeTooltip({ x: 1000, y: 100 }, tip, { width: 1200, height: 280 }), { left: 816, top: 68 });
  // A tall multi-line tooltip near the bottom moves up instead of overflowing.
  assert.equal(placeTooltip({ x: 100, y: 270 }, { width: 170, height: 120 }, { width: 1200, height: 280 }).top, 152);
});

test('high/low labels stay inside the plot; a low near the bottom is labelled above its point', () => {
  const plot = { left: 20, right: 740, top: 20, bottom: 270 };
  assert.equal(extremeLabelY('high', 100, plot), 90);
  assert.equal(extremeLabelY('high', 22, plot), 30);
  assert.equal(extremeLabelY('low', 100, plot), 118);
  assert.equal(extremeLabelY('low', 260, plot), 250);
});
