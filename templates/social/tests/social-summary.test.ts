import assert from 'node:assert/strict';
import test from 'node:test';
import type { Sentiment } from '../src/lib/social-types.ts';
import { barShare, boardMax, describeFearGreedPoint, sentimentConclusion, summarizeFearGreed } from '../src/lib/social-summary.ts';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 14);
const days = (values: number[]) => values.map((value, i) => ({ time: T0 + i * DAY, value }));

function sentiment(values: number[], classification = 'Extreme Fear'): Sentiment {
  const history = days(values);
  const latest = history[history.length - 1] ?? { time: T0, value: 0 };
  return { latest: { ...latest, classification, btcPriceUsd: null }, history };
}

test('the sentence gives the latest value, its class and the range over the days the history spans', () => {
  // 31 daily points = 30 days; low 4 and high 20 are in the middle, not at the ends.
  const values = [12, ...Array.from({ length: 14 }, () => 15), 20, 9, 4, ...Array.from({ length: 12 }, () => 10), 7];
  assert.equal(values.length, 31);
  assert.equal(sentimentConclusion(sentiment(values)), '7, extreme fear, between 4 and 20 over 30 days.');
});

test('the latest reading counts toward the range when it is the new extreme', () => {
  assert.equal(sentimentConclusion(sentiment([12, 20, 9, 5])), '5, extreme fear, between 5 and 20 over 3 days.');
});

test('a flat history says so; one sample or no class gives no sentence', () => {
  assert.equal(sentimentConclusion(sentiment([50, 50, 50], 'Neutral')), '50, neutral, at 50 for all of the last 2 days.');
  assert.equal(sentimentConclusion(sentiment([30])), null);
  assert.equal(sentimentConclusion(sentiment([30, 40], '  ')), null);
});

test('the summary keeps the first low and high and measures whole days', () => {
  const history = days([40, 10, 80, 10, 80, 55]);
  const s = summarizeFearGreed(history);
  assert.ok(s);
  assert.equal(s.low, history[1]);
  assert.equal(s.high, history[2]);
  assert.equal(s.latest, history[5]);
  assert.equal(s.days, 5);
});

test('a hovered day is described against the latest reading', () => {
  const history = days([40, 10, 80, 30, 55]);
  const s = summarizeFearGreed(history);
  assert.ok(s);
  assert.equal(describeFearGreedPoint(history[1]!, s), '4-day low');
  assert.equal(describeFearGreedPoint(history[2]!, s), '4-day high');
  assert.equal(describeFearGreedPoint(history[0]!, s), '15 points below the latest reading');
  assert.equal(describeFearGreedPoint(history[3]!, s), '25 points below the latest reading');
  assert.equal(describeFearGreedPoint(history[4]!, s), 'Latest reading');
});

test('heat bars are a share of the largest score on the board; missing scores get no bar', () => {
  const max = boardMax([20, null, 80, Number.NaN, 40]);
  assert.equal(max, 80);
  assert.equal(barShare(40, max), 0.5);
  assert.equal(barShare(80, max), 1);
  assert.equal(barShare(null, max), null);
  assert.equal(barShare(10, boardMax([null, 0])), null);
});
