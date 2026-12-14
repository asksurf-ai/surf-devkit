// Geometry for hand-written SVG charts. Pure functions, no React; ChartFrame
// (src/components/ui/chart-frame.tsx) is built on them.

export interface Plot {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Maps a domain [d0, d1] onto [r0, r1]. A zero-width domain maps to the middle. */
export function linearScale(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0;
  if (span === 0) return () => (r0 + r1) / 2;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

/**
 * Min and max of the values, widened by `padRatio` of the spread on each side
 * so the line never touches the frame. A flat series gets ±1% around its value.
 * Null when there are no finite values.
 */
export function paddedExtent(values: readonly number[], padRatio = 0.08): [number, number] | null {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min === Infinity) return null;
  const spread = max - min;
  const pad = spread > 0 ? spread * padRatio : Math.abs(max) * 0.01 || 1;
  return [min - pad, max + pad];
}

/**
 * Round tick values (steps of 1, 2, 2.5 or 5 × 10ⁿ) inside [min, max], about
 * `count` of them.
 */
export function niceTicks(min: number, max: number, count: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || count < 1 || max <= min) return [];
  const raw = (max - min) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? 10 * magnitude;
  // Round to the step's precision: 3 × 0.1 is 0.30000000000000004 in floating point.
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)) + 1);
  const ticks: number[] = [];
  // The epsilon keeps a bound that is already a multiple (1e-9 off by float error) as a tick.
  for (let k = Math.ceil(min / step - 1e-9); k * step <= max + step * 1e-9; k += 1) ticks.push(Number((k * step).toFixed(decimals)));
  return ticks;
}

/** `count` evenly spaced times from tMin to tMax, both ends included. */
export function evenTimeTicks(tMin: number, tMax: number, count: number): number[] {
  if (count <= 1 || tMax === tMin) return [tMin];
  return Array.from({ length: count }, (_, k) => tMin + ((tMax - tMin) * k) / (count - 1));
}

/** Index of the time closest to `t` in an ascending list; -1 when empty. */
export function nearestIndex(times: readonly number[], t: number): number {
  if (times.length === 0) return -1;
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((times[mid] as number) < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return 0;
  const after = times[lo] as number;
  const before = times[lo - 1] as number;
  return Math.abs(after - t) < Math.abs(before - t) ? lo : lo - 1;
}

/** Indices of the highest and lowest value (first occurrence). Null when empty. */
export function extremeIndices(values: readonly number[]): { high: number; low: number } | null {
  if (values.length === 0) return null;
  let high = 0;
  let low = 0;
  values.forEach((v, i) => {
    if (v > (values[high] as number)) high = i;
    if (v < (values[low] as number)) low = i;
  });
  return { high, low };
}

/** SVG path "M x,y L x,y …" through the given coordinates. Empty with fewer than two. */
export function linePath(xs: readonly number[], ys: readonly number[]): string {
  if (xs.length < 2) return '';
  return xs.map((x, i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${(ys[i] as number).toFixed(1)}`).join(' ');
}

/**
 * Keyboard stepping over chart samples. Returns the new active index (null =
 * nothing selected), or `undefined` when the key is not a chart key.
 * ←/→ start from the latest/earliest sample when nothing is selected.
 */
export function nextActiveIndex(current: number | null, key: string, count: number): number | null | undefined {
  if (count === 0) return undefined;
  // The series may have shrunk since the index was chosen.
  if (current !== null) current = Math.min(Math.max(current, 0), count - 1);
  switch (key) {
    case 'ArrowLeft':
      return current === null ? count - 1 : Math.max(0, current - 1);
    case 'ArrowRight':
      return current === null ? 0 : Math.min(count - 1, current + 1);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    case 'Escape':
      return null;
    default:
      return undefined;
  }
}

export interface ChartLayoutInput {
  width: number;
  height: number;
  /** Narrow container: smaller left margin. */
  compact: boolean;
  /** Pixels right of the plot for the value labels. */
  yAxisWidth: number;
  /** Pixels at the bottom of the plot kept free for `children` (a volume band). */
  bottomReserve: number;
  /** Pixels kept free at both ends of the time axis, or half a sample slot (candles). */
  xInset: number | 'half-sample';
  /** Number of samples, for the slot width. */
  samples: number;
}

export interface ChartLayout {
  /** The whole drawing area, reserve included. */
  plot: Plot;
  /** Where values are drawn: `plot` minus the bottom reserve (and a 10 px gap). */
  valuePlot: Plot;
  /** Pixel range the time axis maps onto. */
  xRange: readonly [number, number];
  /** Plot width divided by the number of samples: the room one candle or bar has. */
  slot: number;
}

/** Where everything goes in a chart of the given size. */
export function chartLayout(input: ChartLayoutInput): ChartLayout {
  const plot: Plot = {
    left: input.compact ? 12 : 20,
    right: input.width - input.yAxisWidth,
    top: 20,
    bottom: input.height - 30,
  };
  const reserve = Math.max(0, input.bottomReserve);
  const valueBottom = reserve > 0 ? plot.bottom - reserve - 10 : plot.bottom;
  const valuePlot: Plot = { ...plot, bottom: Math.max(plot.top + 20, valueBottom) };
  const plotWidth = Math.max(0, plot.right - plot.left);
  const slot = plotWidth / Math.max(1, input.samples);
  const inset = Math.min(input.xInset === 'half-sample' ? slot / 2 : Math.max(0, input.xInset), plotWidth / 4);
  return { plot, valuePlot, xRange: [plot.left + inset, plot.right - inset], slot };
}

/**
 * Width for the value labels right of the plot, from the longest label
 * (11 px tabular figures are about 6.6 px wide) plus 8 px either side.
 */
export function estimateAxisWidth(labels: readonly string[]): number {
  const longest = labels.reduce((max, label) => Math.max(max, [...label].length), 0);
  return Math.max(44, Math.ceil(longest * 6.6) + 16);
}

/**
 * Top-left of a tooltip of the given size next to point (x, y) inside a
 * width × height box: beside the point on the side with room, then clamped so
 * it never leaves the box (8 px margin).
 */
export function placeTooltip(
  point: { x: number; y: number },
  tip: { width: number; height: number },
  box: { width: number; height: number },
  gap = 14,
  margin = 8,
): { left: number; top: number } {
  const fitsRight = point.x + gap + tip.width <= box.width - margin;
  const preferRight = point.x <= box.width / 2;
  const left = preferRight && fitsRight ? point.x + gap : point.x - gap - tip.width;
  const maxLeft = box.width - tip.width - margin;
  const maxTop = box.height - tip.height - margin;
  return {
    left: Math.max(margin, Math.min(left, maxLeft)),
    top: Math.max(margin, Math.min(point.y - tip.height / 2, maxTop)),
  };
}

/**
 * Baseline y for the label of the highest or lowest sample: above the high,
 * below the low unless that would leave the plot (then above it), always
 * between plot.top + 10 and plot.bottom − 6.
 */
export function extremeLabelY(kind: 'high' | 'low', y: number, plot: Plot): number {
  const min = plot.top + 10;
  const max = plot.bottom - 6;
  const wanted = kind === 'high' || y + 18 > max ? y - 10 : y + 18;
  return Math.max(min, Math.min(wanted, max));
}
