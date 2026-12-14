// Numbers the starter page derives from the /api/price series. Pure functions,
// tested in tests/starter-summary.test.ts. Nothing here invents a value: when
// the series cannot answer a question the result is null and the page leaves
// that part out.

import { conclusion, describeChange, describeRangePosition, rangePosition } from './ui/conclusion.ts';
import { formatSignedPercent } from './ui/format.ts';
import type { PricePoint, StarterPriceData } from './starter-types.ts';

const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
/** The sample used for "24h ago" may be up to this much older than exactly 24 hours. */
const DAY_AGO_TOLERANCE_MS = 3 * HOUR_MS;

export interface SeriesSummary {
  open: PricePoint;
  high: PricePoint;
  low: PricePoint;
  latest: PricePoint;
}

/** First, highest, lowest (first occurrence) and last sample. Null for an empty series. */
export function summarizeSeries(points: readonly PricePoint[]): SeriesSummary | null {
  const open = points[0];
  const latest = points[points.length - 1];
  if (!open || !latest) return null;
  let high = open;
  let low = open;
  for (const point of points) {
    if (point.price > high.price) high = point;
    if (point.price < low.price) low = point;
  }
  return { open, high, low, latest };
}

export interface DayChange {
  /** Latest price minus the price 24 hours earlier, USD. */
  abs: number;
  pct: number;
  /** The sample the change is measured from. */
  from: PricePoint;
}

/**
 * Change over the last 24 hours: from the last sample at or before 24 hours
 * before the latest one. Null when the series is shorter than a day or has a
 * gap there (no sample within 3 hours before the 24-hour mark).
 */
export function changeOver24h(points: readonly PricePoint[]): DayChange | null {
  const latest = points[points.length - 1];
  if (!latest) return null;
  const mark = latest.time - DAY_MS;
  let from: PricePoint | undefined;
  for (const point of points) {
    if (point.time > mark) break;
    from = point;
  }
  if (!from || mark - from.time > DAY_AGO_TOLERANCE_MS) return null;
  const abs = latest.price - from.price;
  return { abs, pct: (abs / from.price) * 100, from };
}

/**
 * The line under the price, e.g.
 * "Down 30.3% over 30 days, in the bottom fifth of its 30-day range."
 * Null when the series has a single sample or never moved.
 */
export function starterConclusion(data: Pick<StarterPriceData, 'points' | 'changePct' | 'days'>): string | null {
  const summary = summarizeSeries(data.points);
  if (!summary) return null;
  const position = rangePosition(summary.latest.price, summary.low.price, summary.high.price);
  return conclusion([
    describeChange(data.changePct, `${data.days} days`),
    describeRangePosition(position, `${data.days}-day`),
  ]);
}

/** What a hovered sample means, for the chart tooltip: "30-day high", or its change since the open. */
export function describeSample(point: PricePoint, summary: SeriesSummary, days: number): string {
  if (point.time === summary.high.time) return `${days}-day high`;
  if (point.time === summary.low.time) return `${days}-day low`;
  if (point.time === summary.open.time) return `${days}-day open`;
  const pct = ((point.price - summary.open.price) / summary.open.price) * 100;
  return `${formatSignedPercent(pct)} since the ${days}-day open`;
}
