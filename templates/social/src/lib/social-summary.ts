// What the social page derives from /api/social. Pure functions, tested in
// tests/social-summary.test.ts. Nothing here invents a value: when the data
// cannot answer a question the result is null and the page leaves it out.

import { conclusion } from './ui/conclusion.ts';
import type { FearGreedPoint, KolRow, Sentiment, TrendingProject } from './social-types.ts';

const DAY_MS = 86_400_000;

export interface FearGreedSummary {
  low: FearGreedPoint;
  high: FearGreedPoint;
  first: FearGreedPoint;
  latest: FearGreedPoint;
  /** Whole days from the first to the latest sample. */
  days: number;
}

/** Lowest and highest (first occurrence), first and latest sample. Null with fewer than two samples. */
export function summarizeFearGreed(history: readonly FearGreedPoint[]): FearGreedSummary | null {
  const first = history[0];
  const latest = history[history.length - 1];
  if (!first || !latest || history.length < 2) return null;
  let low = first;
  let high = first;
  for (const point of history) {
    if (point.value < low.value) low = point;
    if (point.value > high.value) high = point;
  }
  return { low, high, first, latest, days: Math.round((latest.time - first.time) / DAY_MS) };
}

/** "30 days", "1 day". */
function dayCount(days: number): string {
  return `${days} day${days === 1 ? '' : 's'}`;
}

/**
 * Name of the history window for labels: "30-day" (as in "30-day low"), or
 * null when the samples span less than a day, so the page never prints "0D".
 */
export function windowName(summary: FearGreedSummary): string | null {
  return summary.days >= 1 ? `${summary.days}-day` : null;
}

/**
 * The line next to the index: "7, extreme fear, between 4 and 20 over 30 days."
 * Null without at least a day of history or a classification.
 */
export function sentimentConclusion(sentiment: Sentiment): string | null {
  const summary = summarizeFearGreed(sentiment.history);
  const classification = sentiment.latest.classification.trim().toLowerCase();
  if (!summary || summary.days < 1 || !classification) return null;
  const range =
    summary.low.value === summary.high.value
      ? `at ${summary.low.value} for all of the last ${dayCount(summary.days)}`
      : `between ${summary.low.value} and ${summary.high.value} over ${dayCount(summary.days)}`;
  return conclusion([String(sentiment.latest.value), classification, range]);
}

/** What a hovered day means, for the chart tooltip. */
export function describeFearGreedPoint(point: FearGreedPoint, summary: FearGreedSummary): string {
  if (point.time === summary.latest.time) return 'Latest reading';
  // A flat series has no low or high worth naming.
  if (summary.low.value !== summary.high.value) {
    const window = windowName(summary);
    if (point.time === summary.low.time) return window ? `${window} low` : 'Lowest reading';
    if (point.time === summary.high.time) return window ? `${window} high` : 'Highest reading';
  }
  const diff = point.value - summary.latest.value;
  if (diff === 0) return 'Same as the latest reading';
  return `${Math.abs(diff)} point${Math.abs(diff) === 1 ? '' : 's'} ${diff > 0 ? 'above' : 'below'} the latest reading`;
}

/**
 * Bar length for a score as a share of the board's largest, 0–1. Rows
 * without a score get null (no bar); a board whose scores are all 0 or
 * missing draws no bars.
 */
export function barShare(value: number | null, max: number): number | null {
  if (value === null || !Number.isFinite(value) || !(max > 0)) return null;
  return Math.min(1, Math.max(0, value / max));
}

/** Largest finite score on a board, 0 when there is none. */
export function boardMax(values: ReadonlyArray<number | null>): number {
  return values.reduce<number>((max, v) => (v !== null && Number.isFinite(v) && v > max ? v : max), 0);
}

/** The price change that matches the heat window: 24h for "24h", 7d for "7d". */
export function trendingChange(project: TrendingProject, range: '24h' | '7d'): number | null {
  return range === '7d' ? project.priceChange7dPct : project.priceChange24hPct;
}

/** Display name and secondary label of a trending row: "Alpha" / "ALP", or the symbol alone. */
export function trendingName(project: TrendingProject): { name: string; symbol: string | null } {
  if (project.name) return { name: project.name, symbol: project.symbol };
  return { name: project.symbol ?? 'Unnamed', symbol: null };
}

/** "@handle", or the bare name for FOMO-only traders ("fomo:<handle>"). */
export function kolHandle(row: KolRow): { text: string; fomo: boolean } {
  if (row.handle.startsWith('fomo:')) return { text: row.handle.slice(5), fomo: true };
  return { text: `@${row.handle.replace(/^@/, '')}`, fomo: false };
}

/** Upstream risk flag ("bot_suspect") as a tag ("Bot suspect"). */
export function riskLabel(flag: string): string {
  const text = flag.replace(/[_-]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : flag;
}
