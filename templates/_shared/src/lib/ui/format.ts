// Number and time formatting for the UI. Pure functions, no React.
// Every time is shown in UTC and says so. Missing or non-finite values are "—".

import type { AuthBillingHint } from '../api-types.ts';

export const MISSING = '—';
/** U+2212: a real minus sign lines up with "+" in tabular figures. */
export const MINUS = '−';

const SUBSCRIPT_DIGITS = '₀₁₂₃₄₅₆₇₈₉';

const grouped = (digits: number) =>
  new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

const ok = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** 46829.78 → "46,829.78". */
export function formatNumber(value: number | null | undefined, digits = 2): string {
  return ok(value) ? grouped(digits).format(value) : MISSING;
}

/** 46829.78 → "$46,829.78"; negative values keep a minus sign. */
export function formatUsd(value: number | null | undefined, digits = 2): string {
  if (!ok(value)) return MISSING;
  const sign = value < 0 ? MINUS : '';
  return `${sign}$${grouped(digits).format(Math.abs(value))}`;
}

/**
 * A price that may be tiny. From $1: two decimals; $0.01 to $1: four
 * decimals ($0.0827). Below that it
 * keeps four significant digits; with four or more zeros after the decimal
 * point the zeros are counted in a subscript: 0.000001547 → "$0.0₅1547".
 */
export function formatPrice(value: number | null | undefined): string {
  if (!ok(value) || value < 0) return MISSING;
  if (value === 0 || value >= 1) return formatUsd(value);
  if (value >= 0.01) return formatUsd(value, 4);
  const [mantissa = '', exponent = '0'] = value.toExponential(3).split('e');
  const digits = mantissa.replace('.', '').replace(/0+$/, '');
  const zeros = -Number(exponent) - 1;
  if (zeros < 4) return `$0.${'0'.repeat(zeros)}${digits}`;
  const count = [...String(zeros)].map((d) => SUBSCRIPT_DIGITS[Number(d)]).join('');
  return `$0.0${count}${digits}`;
}

/**
 * Large amounts abbreviated from one million up: 170_050_000 → "170.05M",
 * 30e9 → "30.00B". Below that, grouped with up to `digits` decimals.
 */
export function formatCompact(value: number | null | undefined, digits = 2): string {
  if (!ok(value)) return MISSING;
  const abs = Math.abs(value);
  const sign = value < 0 ? MINUS : '';
  const units: Array<[number, string]> = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
  ];
  for (const [size, suffix] of units) {
    if (abs >= size) return `${sign}${(abs / size).toFixed(2)}${suffix}`;
  }
  return `${sign}${new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(abs)}`;
}

/** Axis labels: whole dollars from 1,000 up, compact from 1M up. */
export function formatAxisUsd(value: number): string {
  if (!ok(value)) return MISSING;
  const abs = Math.abs(value);
  if (abs >= 1e6) return `${value < 0 ? MINUS : ''}$${formatCompact(abs)}`;
  if (abs >= 1000) return formatUsd(value, 0);
  if (value < 0 || abs >= 1) return formatUsd(value);
  // Ticks are round numbers: $0.50, $0.0825, not $0.5000.
  if (abs >= 0.01) return `$${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(value)}`;
  return formatPrice(value);
}

/** +1.23% / −1.77% / 0.00%. */
export function formatSignedPercent(value: number | null | undefined, digits = 2): string {
  if (!ok(value)) return MISSING;
  const sign = value > 0 ? '+' : value < 0 ? MINUS : '';
  return `${sign}${Math.abs(value).toFixed(digits)}%`;
}

/** +1,234.56 / −844.13: a change in a unit the label already names. */
export function formatSignedNumber(value: number | null | undefined, digits = 2): string {
  if (!ok(value)) return MISSING;
  const sign = value > 0 ? '+' : value < 0 ? MINUS : '';
  return `${sign}${grouped(digits).format(Math.abs(value))}`;
}

/** +$1,234.56 / −$844.13. */
export function formatSignedUsd(value: number | null | undefined, digits = 2): string {
  if (!ok(value)) return MISSING;
  const sign = value > 0 ? '+' : value < 0 ? MINUS : '';
  return `${sign}$${grouped(digits).format(Math.abs(value))}`;
}

/** "up" | "down" | "flat", for the ui-up / ui-down classes. Null when unknown. */
export function toneOf(value: number | null | undefined): 'up' | 'down' | 'flat' | null {
  if (!ok(value)) return null;
  return value > 0 ? 'up' : value < 0 ? 'down' : 'flat';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n: number) => String(n).padStart(2, '0');

/** "Dec 14" (UTC). */
export function formatUtcDay(unixMs: number | null | undefined): string {
  if (!ok(unixMs)) return MISSING;
  const d = new Date(unixMs);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** "10:36" (UTC, 24-hour). Add " UTC" yourself where the label stands alone. */
export function formatUtcClock(unixMs: number | null | undefined): string {
  if (!ok(unixMs)) return MISSING;
  const d = new Date(unixMs);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/** "Dec 14 10:36 UTC". */
export function formatUtcDateTime(unixMs: number | null | undefined): string {
  if (!ok(unixMs)) return MISSING;
  return `${formatUtcDay(unixMs)} ${formatUtcClock(unixMs)} UTC`;
}

/** Who pays for the request, from the route's authModeHint. */
export function formatBilling(hint: AuthBillingHint | null | undefined): string {
  if (hint === 'anonymous') return 'Anonymous · free daily quota';
  if (hint === 'api-key') return 'Billed to your API key';
  return 'CLI key if saved, else free daily quota';
}
