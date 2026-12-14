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
  /** Second, quieter label: the token name when its symbol is shared, else null. */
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

/** Symbols that appear on more than one listed token (e.g. two `VITALIK`s). */
export function sharedSymbols(tokens: readonly TokenHolding[]): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const token of tokens) {
    const symbol = token.symbol.toUpperCase();
    if (seen.has(symbol)) shared.add(symbol);
    seen.add(symbol);
  }
  return shared;
}

function valued<T extends { usdValue: number }>(items: readonly T[]): T[] {
  return items.filter((item) => Number.isFinite(item.usdValue) && item.usdValue > 0).sort((a, b) => b.usdValue - a.usdValue);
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
  const tokens = valued(holdings.tokens);
  const omittedUsd = holdings.tokensOmittedUsd > 0 ? holdings.tokensOmittedUsd : 0;
  const total = tokens.reduce((sum, t) => sum + t.usdValue, 0) + omittedUsd;
  if (total <= 0) return null;

  const shared = sharedSymbols(tokens);
  const bars: AllocationBar[] = tokens.slice(0, top).map((t) => ({
    key: tokenKey(t),
    label: t.symbol,
    detail: shared.has(t.symbol.toUpperCase()) ? t.name : null,
    usdValue: t.usdValue,
    sharePct: (t.usdValue / total) * 100,
    rest: false,
  }));
  const restCount = Math.max(0, tokens.length - top) + holdings.tokensOmitted;
  const restUsd = tokens.slice(top).reduce((sum, t) => sum + t.usdValue, 0) + omittedUsd;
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

/** Dollar amount for the sentence: whole dollars from $100, cents below. */
function sentenceUsd(value: number): string {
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
  const named = largest.detail ? `${largest.label} (${largest.detail})` : largest.label;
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

  // "Small positions" are the rows past the normal TOKEN_ROWS limit, so the
  // sentence stays the same after "Show all" lists them.
  const tokens = valued(holdings.tokens ?? []);
  const beyond = tokens.slice(TOKEN_ROWS);
  const smallCount = beyond.length + holdings.tokensOmitted;
  const smallUsd = beyond.reduce((sum, t) => sum + t.usdValue, 0) + Math.max(0, holdings.tokensOmittedUsd);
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
