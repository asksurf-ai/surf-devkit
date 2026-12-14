import assert from 'node:assert/strict';
import test from 'node:test';
import { klineAxisLabelWidth, plannedKlineQuery, xTickRatios } from '../src/lib/kline-ui.ts';

test('no candle request before the user opens the panel, whatever else changes', () => {
  // A page load, picking ETH on an asset card, and the dashboard's refresh button:
  // none of them may reach /api/klines while the panel is closed.
  for (const symbol of ['BTC', 'ETH']) {
    for (const interval of ['1h', '4h', '1d'] as const) {
      for (const manualRefresh of [false, true]) {
        assert.equal(plannedKlineQuery({ opened: false, symbol, interval, manualRefresh }), null);
      }
    }
  }
});

test('once opened: one request for the shown symbol and interval, refresh=1 only on a manual refresh', () => {
  assert.equal(plannedKlineQuery({ opened: true, symbol: 'BTC', interval: '4h', manualRefresh: false }), 'symbol=BTC&interval=4h');
  assert.equal(plannedKlineQuery({ opened: true, symbol: 'ETH', interval: '1d', manualRefresh: true }), 'symbol=ETH&interval=1d&refresh=1');
});

// Same anchoring as the chart: first label left-aligned, last right-aligned, others centred.
function labelExtents(plotWidth: number, labelWidth: number): Array<[number, number]> {
  const ratios = xTickRatios(plotWidth, labelWidth);
  return ratios.map((ratio, i) => {
    const x = ratio * plotWidth;
    if (ratios.length > 1 && i === 0) return [x, x + labelWidth];
    if (i === ratios.length - 1) return [x - labelWidth, x];
    return [x - labelWidth / 2, x + labelWidth / 2];
  });
}

test('x-axis time labels never overlap, from phone to desktop widths', () => {
  for (const interval of ['1h', '4h', '1d'] as const) {
    const labelWidth = klineAxisLabelWidth(interval);
    for (let plotWidth = 120; plotWidth <= 1200; plotWidth += 4) {
      const extents = labelExtents(plotWidth, labelWidth);
      assert.ok(extents.length >= 1);
      for (const [left, right] of extents) {
        assert.ok(left >= 0 && right <= plotWidth, `${interval} @${plotWidth}: label outside plot`);
      }
      extents.forEach(([left], i) => {
        const previous = extents[i - 1];
        if (previous) assert.ok(left > previous[1], `${interval} @${plotWidth}: labels ${i - 1} and ${i} overlap`);
      });
    }
  }
});

test('wide charts keep five time labels; a phone-width hourly chart drops to its ends', () => {
  assert.equal(xTickRatios(700, klineAxisLabelWidth('1h')).length, 5);
  assert.deepEqual(xTickRatios(244, klineAxisLabelWidth('1h')), [0, 1]);
});
