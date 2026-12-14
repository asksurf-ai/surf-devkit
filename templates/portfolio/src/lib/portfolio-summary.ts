// Numbers the portfolio page derives from /api/portfolio: the allocation bars,
// the sentence under the net worth and the sample spacing. Pure functions,
// tested in tests/portfolio-summary.test.ts. Nothing here invents a value:
// when the data cannot answer, the result is null and the page leaves it out.

import { TOKEN_ROWS, type ChainValue, type NetWorthPoint, type PortfolioHoldings, type TokenHolding } from './portfolio-types.ts';
import { chainLabel } from './portfolio-ui.ts';
import { conclusion } from './ui/conclusion.ts';
import { formatUsd } from './ui/format.ts';

/** Bars drawn one by one before the rest is folded into a final "N more" bar. */
export const TOP_TOKEN_BARS = 7;
export const TOP_CHAIN_BARS = 6;

export interface AllocationBar {
  key: string;
  label: string;
  /**
   * Second, quieter label when another drawn bar has the same symbol: the
   * token name, or the chain when the names are the same or missing. Else null.
   */
  detail: string | null;
  usdValue: number;
  /** Share of the whole, 0–100. */
  sharePct: number;
  /** The folded remainder, drawn last in neutral grey. */
  rest: boolean;
}

/** Stable identity of a token row: the same symbol can belong to several tokens. */
export function tokenKey(token: Pick<TokenHolding, 'chain' | 'tokenAddress'>): string {
  return `${token.chain ?? ''}:${token.tokenAddress.toLowerCase()}`;
}

/**
 * What tells a token apart from the other `shown` tokens with its symbol (two
 * `VITALIK`s, or ETH on Ethereum and on Base): its name if no other one has
 * that name, else its chain. Null when its symbol is not shared within `shown`.
 */
export function tokenDistinction(token: TokenHolding, shown: readonly TokenHolding[]): string | null {
  const symbol = token.symbol.toUpperCase();
  const twins = shown.filter((t) => t !== token && t.symbol.toUpperCase() === symbol);
  if (twins.length === 0) return null;
  const name = token.name?.trim();
  if (name && !twins.some((t) => t.name?.trim().toLowerCase() === name.toLowerCase())) return name;
  return chainLabel(token.chain);
}

/** "VITALIK · The ETH Bull", or the bare symbol when nothing needs telling apart. */
function barName(bar: AllocationBar): string {
  return bar.detail ? `${bar.label} · ${bar.detail}` : bar.label;
}

const positiveValue = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

function byValueDesc<T extends { usdValue: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => positiveValue(b.usdValue) - positiveValue(a.usdValue));
}

function valued<T extends { usdValue: number }>(items: readonly T[]): T[] {
  return byValueDesc(items).filter((item) => positiveValue(item.usdValue) > 0);
}

function sumValue(items: ReadonlyArray<{ usdValue: number }>): number {
  return items.reduce((sum, item) => sum + positiveValue(item.usdValue), 0);
}

/**
 * Bars for "By token": the largest `top` tokens (each token separately, not
 * merged by symbol), then one bar for everything else, listed rows beyond
 * `top` plus the rows the API left out. Shares are of the sum of all token
 * values, omitted ones included. Null when the token list failed or holds no
 * value.
 */
export function tokenAllocation(holdings: PortfolioHoldings, top = TOP_TOKEN_BARS): AllocationBar[] | null {
  if (holdings.tokens === null) return null;
  const omittedUsd = positiveValue(holdings.tokensOmittedUsd);
  const total = sumValue(holdings.tokens) + omittedUsd;
  if (total <= 0) return null;

  // Names are told apart only among the drawn bars, so the bars read the same
  // whether the response carries 50 rows or all of them.
  const drawn = valued(holdings.tokens).slice(0, top);
  const bars: AllocationBar[] = drawn.map((t) => ({
    key: tokenKey(t),
    label: t.symbol,
    detail: tokenDistinction(t, drawn),
    usdValue: t.usdValue,
    sharePct: (t.usdValue / total) * 100,
    rest: false,
  }));
  // Counted over every row, $0 ones included: the server's tokensOmitted counts
  // them too, so "N more" does not change after "Show all".
  const restCount = holdings.tokens.length - drawn.length + holdings.tokensOmitted;
  const restUsd = total - sumValue(drawn);
  if (restCount > 0 && restUsd > 0) {
    bars.push({ key: 'rest', label: `${restCount.toLocaleString('en-US')} more`, detail: null, usdValue: restUsd, sharePct: (restUsd / total) * 100, rest: true });
  }
  return bars;
}

/** Bars for "By chain": the largest `top` chains, then the rest. Null when the chain list failed or holds no value. */
export function chainAllocation(chains: readonly ChainValue[] | null, top = TOP_CHAIN_BARS): AllocationBar[] | null {
  if (chains === null) return null;
  const list = valued(chains);
  const total = list.reduce((sum, c) => sum + c.usdValue, 0);
  if (total <= 0) return null;
  const bars: AllocationBar[] = list.slice(0, top).map((c) => ({
    key: c.chain,
    label: chainLabel(c.chain),
    detail: null,
    usdValue: c.usdValue,
    sharePct: (c.usdValue / total) * 100,
    rest: false,
  }));
  const rest = list.slice(top);
  const restUsd = rest.reduce((sum, c) => sum + c.usdValue, 0);
  if (rest.length > 0) {
    bars.push({ key: 'rest', label: `${rest.length} more`, detail: null, usdValue: restUsd, sharePct: (restUsd / total) * 100, rest: true });
  }
  return bars;
}

/** Whole percent; a share that is not all of it never rounds up to "100%". */
function wholePercent(pct: number): string {
  if (pct < 100 && Math.round(pct) >= 100) return 'over 99%';
  if (pct > 0 && Math.round(pct) < 1) return 'under 1%';
  return `${Math.round(pct)}%`;
}

/** Dollar amount for the sentence: whole dollars from $100, cents below, never "$0.00" for dust. */
function sentenceUsd(value: number): string {
  if (value > 0 && value < 0.005) return 'under $0.01';
  return formatUsd(value, value >= 100 ? 0 : 2);
}

/**
 * The line under the net worth, e.g.
 * "7 tokens hold 72% of the token value, the largest (MEH) 19%; another
 * 2,364 small positions total $6,367."
 * Built from the token list only (the 24h change already sits next to the
 * number). Null when the token list failed or holds no value.
 */
export function portfolioConclusion(holdings: PortfolioHoldings, top = TOP_TOKEN_BARS): string | null {
  const bars = tokenAllocation(holdings, top);
  const largest = bars?.[0];
  if (!bars || !largest || largest.rest) return null;
  const named = barName(largest);
  const listed = bars.filter((b) => !b.rest);
  const rest = bars.find((b) => b.rest);

  let main: string;
  if (rest) {
    const topShare = listed.reduce((sum, b) => sum + b.sharePct, 0);
    main = `${listed.length} tokens hold ${wholePercent(topShare)} of the token value, the largest (${named}) ${wholePercent(largest.sharePct)}`;
  } else if (listed.length === 1) {
    main = `all of the token value is in ${named}`;
  } else {
    main = `${named} is the largest of ${listed.length} tokens at ${wholePercent(largest.sharePct)}`;
  }

  // "Small positions" are the rows past the normal TOKEN_ROWS limit, cut the
  // way the server cuts (by value, $0 rows included), so the sentence stays the
  // same after "Show all" lists them.
  const beyond = byValueDesc(holdings.tokens ?? []).slice(TOKEN_ROWS);
  const smallCount = beyond.length + holdings.tokensOmitted;
  const smallUsd = sumValue(beyond) + positiveValue(holdings.tokensOmittedUsd);
  const clauses = [main];
  if (smallCount > 0 && smallUsd > 0) {
    clauses.push(
      `another ${smallCount.toLocaleString('en-US')} small ${smallCount === 1 ? 'position totals' : 'positions total'} ${sentenceUsd(smallUsd)}`,
    );
  }
  return conclusion(clauses, '; ');
}

/** Typical gap between samples (the median), in ms. Null with fewer than two samples. */
export function sampleSpacingMs(points: readonly NetWorthPoint[]): number | null {
  const gaps: number[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    if (prev && curr) gaps.push(curr.time - prev.time);
  }
  if (gaps.length === 0) return null;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  return gaps.length % 2 === 1 ? (gaps[mid] ?? null) : ((gaps[mid - 1] ?? 0) + (gaps[mid] ?? 0)) / 2;
}

/** "5 min", "1 h", "90 s": a sample spacing for the figures column. */
export function formatSpacing(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min`;
  const hours = ms / 3_600_000;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
}
