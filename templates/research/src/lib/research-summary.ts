// What the research page derives from /api/research. Pure functions, tested in
// tests/research-summary.test.ts. Nothing here invents a value: when the data
// cannot answer a question the result is null (or the row is left out).

import { conclusion, percentMagnitude } from './ui/conclusion.ts';
import { formatCompact, formatPrice, formatUsd } from './ui/format.ts';
import type { ResearchProject, TokenFundamentals } from './research-types.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Oct 6, 2025" (UTC). The brief list and the all-time high/low need the year. */
export function formatUtcDate(unixMs: number | null): string {
  if (unixMs === null || !Number.isFinite(unixMs)) return '—';
  const d = new Date(unixMs);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/** "$1.52B" for large amounts, "$812,400.00" below a million. */
export function formatCompactUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value >= 1e6 ? `$${formatCompact(value)}` : formatUsd(value);
}

/**
 * How far the price is below the all-time high, e.g.
 * "31.2% below its all-time high of $126,080.00 (Oct 6, 2025)". Null without a
 * positive price and high. A price at or above the recorded high (the high
 * lags the spot price) reads "at its all-time high".
 */
export function describeAthDistance(token: TokenFundamentals): string | null {
  const { priceUsd: price, allTimeHighUsd: high } = token;
  if (price === null || high === null || !Number.isFinite(price) || !Number.isFinite(high) || price <= 0 || high <= 0) return null;
  const date = token.allTimeHighTime !== null ? ` (${formatUtcDate(token.allTimeHighTime)})` : '';
  const below = ((high - price) / high) * 100;
  if (below < 0.05) return `at its all-time high of ${formatPrice(high)}${date}`;
  return `${percentMagnitude(below)} below its all-time high of ${formatPrice(high)}${date}`;
}

/**
 * Circulating as a share of total, 0–100. Null when either number is missing
 * or 0 (upstream sends 0 for unknown supplies), or when circulating exceeds
 * total (inconsistent data).
 */
export function circulatingPercent(token: TokenFundamentals): number | null {
  const { circulatingSupply: circulating, totalSupply: total } = token;
  if (circulating === null || total === null || !Number.isFinite(circulating) || !Number.isFinite(total)) return null;
  if (circulating <= 0 || total <= 0) return null;
  if (circulating > total) return null;
  return (circulating / total) * 100;
}

/** "94.8% of the total supply circulates"; null when the share is unknown. */
export function describeCirculatingShare(token: TokenFundamentals): string | null {
  const share = circulatingPercent(token);
  if (share === null) return null;
  if (share >= 99.95) return 'all of the total supply circulates';
  return `${percentMagnitude(share)} of the total supply circulates`;
}

/**
 * The line under the price: the distance from the all-time high and the
 * circulating share, each only when the API returned what it needs, e.g.
 * "31.2% below its all-time high of $126,080.00 (Oct 6, 2025); 94.8% of the total supply circulates."
 * Null when neither can be computed.
 */
export function researchConclusion(token: TokenFundamentals | null): string | null {
  if (!token) return null;
  const clauses = [describeAthDistance(token), describeCirculatingShare(token)].filter((c): c is string => c !== null);
  return clauses.length > 0 ? conclusion(clauses, '; ') : null;
}

export interface FootprintRow {
  key: 'raised' | 'tge' | 'x' | 'chains' | 'exchanges';
  label: string;
  value: string;
  /** Smaller second line, e.g. the follower count. */
  detail?: string;
  /** Tooltip on the label: what the row means. */
  hint?: string;
}

const TGE_LABELS: Record<string, string> = { pre: 'Not yet', upcoming: 'Upcoming', post: 'Done' };
const LIST_LIMIT = 6;

function shortList(items: readonly string[]): string {
  const shown = items.slice(0, LIST_LIMIT).join(', ');
  return items.length > LIST_LIMIT ? `${shown} +${items.length - LIST_LIMIT} more` : shown;
}

/**
 * The "Capital & footprint" key-value cells. A row with nothing to say is left
 * out rather than shown as "—". `chains` are where the token has a contract
 * (wrapped tokens included), not the project's own chain, hence the label
 * "Token Contracts On" and its hint. An unknown X follower count is null
 * (the API's 0), so it is not printed as "0 followers".
 */
export function footprintRows(project: ResearchProject): FootprintRow[] {
  const rows: FootprintRow[] = [];
  if (project.totalRaiseUsd !== null) {
    const rounds = project.fundingRounds.length;
    rows.push({
      key: 'raised',
      label: 'Total raised',
      value: formatCompactUsd(project.totalRaiseUsd),
      detail: rounds > 0 ? `${rounds} round${rounds === 1 ? '' : 's'} listed` : undefined,
    });
  }
  if (project.tgeStatus) {
    rows.push({ key: 'tge', label: 'TGE', value: TGE_LABELS[project.tgeStatus] ?? project.tgeStatus });
  }
  const handle = project.xHandle ? `@${project.xHandle.replace(/^@/, '')}` : null;
  const followers = project.xFollowers !== null ? `${formatCompact(project.xFollowers)} followers` : undefined;
  if (handle) {
    rows.push({ key: 'x', label: 'X', value: handle, detail: followers });
  } else if (followers) {
    rows.push({ key: 'x', label: 'X', value: followers });
  }
  if (project.chains.length > 0) {
    rows.push({
      key: 'chains',
      label: 'Token Contracts On',
      value: shortList(project.chains),
      hint: 'Chains with a listed token contract, including wrapped tokens',
    });
  }
  if (project.exchanges.length > 0) {
    rows.push({ key: 'exchanges', label: 'Listed on', value: shortList(project.exchanges) });
  }
  return rows;
}
