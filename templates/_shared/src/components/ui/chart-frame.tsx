'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  chartLayout,
  estimateAxisWidth,
  evenTimeTicks,
  extremeIndices,
  extremeLabelY,
  linePath,
  linearScale,
  nearestIndex,
  nextActiveIndex,
  niceTicks,
  paddedExtent,
  placeTooltip,
  type Plot,
} from '@/lib/ui/chart-scale';

/** Below this container width the chart uses its compact layout (3 time labels). */
const COMPACT_WIDTH = 560;

export interface ChartScales {
  /** Time (ms) → x pixel. */
  x: (time: number) => number;
  /** Value → y pixel, inside `valuePlot`. */
  y: (value: number) => number;
  /** The whole drawing area, including the bottom reserve. */
  plot: Plot;
  /** Where values, grid and value labels go: `plot` minus `bottomReserve`. */
  valuePlot: Plot;
  /** The band kept free below the values (a volume histogram), or null without `bottomReserve`. */
  reserve: { top: number; bottom: number } | null;
  /** Room one sample has on the time axis: size candle bodies and bars from it. */
  slot: number;
  width: number;
  height: number;
  compact: boolean;
}

export interface ChartFrameProps<P> {
  /** Ascending by time. */
  points: readonly P[];
  time: (point: P) => number;
  /** The value the crosshair, the extremes and the default line follow. */
  value: (point: P) => number;
  /** Accessible name, e.g. "BTC price, last 30 days". Arrow-key help is appended. */
  label: string;
  formatY: (value: number) => string;
  formatX: (time: number) => string;
  /** Selected sample (controlled). Null = none; the page shows the latest value. */
  activeIndex: number | null;
  onActiveIndexChange: (index: number | null) => void;
  /** Tooltip for the selected sample: say what the point means, not only its number. */
  tooltip?: (point: P, index: number) => ReactNode;
  /** Y range; default: the values padded by 8%. Pass it when your series has highs and lows (candles). */
  domain?: readonly [number, number];
  /** X range; default: first to last sample. A later end draws a dotted extension (short history). */
  timeDomain?: readonly [number, number];
  /** Pixel height on wide and narrow containers. */
  height?: number;
  compactHeight?: number;
  /** Time labels on a wide container (narrow ones always get 3). */
  xTicks?: number;
  yTicks?: number;
  /** Width of the value labels right of the plot. Default: estimated from the longest label. */
  yAxisWidth?: number;
  /** Pixels at the bottom kept free for `children`, e.g. a volume band under candles. */
  bottomReserve?: number;
  /** Free space at both ends of the time axis: pixels, or 'half-sample' so the first and last candle fit. */
  xInset?: number | 'half-sample';
  /** Label the highest and lowest sample. Default true. */
  markExtremes?: boolean;
  /** Accent dot on the latest sample. Default true. */
  showEndDot?: boolean;
  /** Accent dot on the selected sample (the crosshair is always drawn). Default true. */
  showFocusDot?: boolean;
  /** A dotted reference line, e.g. the value 24 hours ago. */
  baseline?: { value: number; label?: string } | null;
  /** Draw the series yourself (candles, bars). Default: line plus a faint area. */
  children?: (scales: ChartScales) => ReactNode;
}

/**
 * The frame around a hand-written SVG chart: grid, axis labels, high/low marks,
 * crosshair and tooltip, pointer and ←/→/Home/End/Esc keys. Measures its own
 * width; give it the series and draw anything extra through `children`.
 */
export function ChartFrame<P>({
  points,
  time,
  value,
  label,
  formatY,
  formatX,
  activeIndex,
  onActiveIndexChange,
  tooltip,
  domain,
  timeDomain,
  height = 280,
  compactHeight = 220,
  xTicks = 6,
  yTicks = 6,
  yAxisWidth,
  bottomReserve = 0,
  xInset = 0,
  markExtremes = true,
  showEndDot = true,
  showFocusDot = true,
  baseline = null,
  children,
}: ChartFrameProps<P>) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(720);
  const [tipSize, setTipSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const node = hostRef.current;
    if (!node) return;
    const measure = () => setWidth(Math.max(240, Math.floor(node.getBoundingClientRect().width)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const compact = width < COMPACT_WIDTH;
  const chartHeight = compact ? compactHeight : height;

  const times = useMemo(() => points.map(time), [points, time]);
  const values = useMemo(() => points.map(value), [points, value]);

  const geometry = useMemo(() => {
    const yDomain = domain ?? paddedExtent(baseline ? [...values, baseline.value] : values);
    const first = times[0];
    const last = times[times.length - 1];
    if (!yDomain || first === undefined || last === undefined) return null;
    const [t0, t1] = timeDomain ?? [first, last];
    const yTickValues = niceTicks(yDomain[0], yDomain[1], compact ? 4 : yTicks);
    const layout = chartLayout({
      width,
      height: chartHeight,
      compact,
      yAxisWidth: yAxisWidth ?? estimateAxisWidth(yTickValues.map(formatY)),
      bottomReserve,
      xInset,
      samples: points.length,
    });
    const { plot, valuePlot, xRange, slot } = layout;
    const x = linearScale(t0, t1, xRange[0], xRange[1]);
    const y = linearScale(yDomain[0], yDomain[1], valuePlot.bottom, valuePlot.top);
    const scales: ChartScales = {
      x,
      y,
      plot,
      valuePlot,
      reserve: bottomReserve > 0 ? { top: valuePlot.bottom + 10, bottom: plot.bottom } : null,
      slot,
      width,
      height: chartHeight,
      compact,
    };
    return {
      scales,
      t0,
      t1,
      xRange,
      yTickValues,
      xTickTimes: evenTimeTicks(t0, t1, compact ? 3 : xTicks),
      xs: times.map(x),
      ys: values.map(y),
      extremes: markExtremes && points.length > 2 ? extremeIndices(values) : null,
    };
  }, [baseline, bottomReserve, chartHeight, compact, domain, formatY, markExtremes, points.length, timeDomain, times, values, width, xInset, xTicks, yAxisWidth, yTicks]);

  // Measure the tooltip after each change of sample so it can be kept inside the chart.
  useLayoutEffect(() => {
    const node = tipRef.current;
    if (!node) return;
    const next = { width: node.offsetWidth, height: node.offsetHeight };
    setTipSize((prev) => (prev.width === next.width && prev.height === next.height ? prev : next));
  }, [activeIndex, width]);

  const pick = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      if (!geometry) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      const [left, right] = geometry.xRange;
      const px = Math.min(right, Math.max(left, ((event.clientX - rect.left) / rect.width) * width));
      const t = geometry.t0 + ((px - left) / (right - left || 1)) * (geometry.t1 - geometry.t0);
      const index = nearestIndex(times, t);
      onActiveIndexChange(index >= 0 ? index : null);
    },
    [geometry, onActiveIndexChange, times, width],
  );

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const next = nextActiveIndex(activeIndex, event.key, points.length);
    if (next === undefined) return;
    event.preventDefault();
    onActiveIndexChange(next);
  };

  if (!geometry) return null;
  const { scales, xs, ys, extremes } = geometry;
  const { valuePlot } = scales;
  const lastIndex = points.length - 1;
  const endX = xs[lastIndex] ?? valuePlot.left;
  const endY = ys[lastIndex] ?? valuePlot.bottom;
  const activeX = activeIndex !== null ? xs[activeIndex] : undefined;
  const activeY = activeIndex !== null ? ys[activeIndex] : undefined;
  const activePoint = activeIndex !== null ? points[activeIndex] : undefined;
  const tipActive = Boolean(tooltip) && activePoint !== undefined && activeX !== undefined && activeY !== undefined;
  const tipPosition =
    tipActive && activeX !== undefined && activeY !== undefined
      ? placeTooltip({ x: activeX, y: activeY }, tipSize, { width, height: chartHeight })
      : null;
  const path = linePath(xs, ys);

  return (
    <div className="ui-chart-host" ref={hostRef} data-compact={compact}>
      <svg
        className="ui-chart"
        width={width}
        height={chartHeight}
        viewBox={`0 0 ${width} ${chartHeight}`}
        role="img"
        tabIndex={0}
        aria-label={`${label}. ${points.length} samples; use the left and right arrow keys to read them.`}
        onPointerDown={pick}
        onPointerMove={pick}
        onPointerLeave={(event) => {
          // Lifting a finger also fires pointerleave; keep a tapped point selected on touch.
          if (event.pointerType === 'mouse') onActiveIndexChange(null);
        }}
        onKeyDown={onKeyDown}
      >
        <g aria-hidden="true">
          {geometry.yTickValues.map((tick) => (
            <g key={tick}>
              <line className="grid" x1={valuePlot.left} x2={valuePlot.right} y1={scales.y(tick)} y2={scales.y(tick)} />
              <text className="tick" x={valuePlot.right + 8} y={scales.y(tick) + 4}>
                {formatY(tick)}
              </text>
            </g>
          ))}
          {geometry.xTickTimes.map((t, k, all) => (
            <text
              key={t}
              className="tick"
              x={scales.x(t)}
              y={chartHeight - 8}
              textAnchor={k === 0 ? 'start' : k === all.length - 1 ? 'end' : 'middle'}
            >
              {formatX(t)}
            </text>
          ))}

          {baseline ? (
            <g>
              <line className="baseline" x1={valuePlot.left} x2={valuePlot.right} y1={scales.y(baseline.value)} y2={scales.y(baseline.value)} />
              {baseline.label ? (
                <text className="baseline-label" x={valuePlot.left + 4} y={scales.y(baseline.value) - 6}>
                  {baseline.label}
                </text>
              ) : null}
            </g>
          ) : null}

          {children ? (
            children(scales)
          ) : path ? (
            <>
              <path className="series-area" d={`${path} L${endX.toFixed(1)},${valuePlot.bottom} L${(xs[0] ?? 0).toFixed(1)},${valuePlot.bottom} Z`} />
              <path className="series-line" d={path} />
            </>
          ) : null}

          {geometry.t1 > (times[lastIndex] ?? geometry.t1) ? (
            <line className="extension" x1={endX} x2={geometry.xRange[1]} y1={endY} y2={endY} />
          ) : null}

          {extremes && extremes.high !== extremes.low
            ? (['high', 'low'] as const).map((kind) => {
                const i = extremes[kind];
                const x = xs[i] ?? 0;
                const y = ys[i] ?? 0;
                const anchor = x < valuePlot.left + 60 ? 'start' : x > valuePlot.right - 60 ? 'end' : 'middle';
                return (
                  <g key={kind}>
                    <circle className="annot-dot" cx={x} cy={y} r={3} />
                    {i !== activeIndex ? (
                      <text className="annot" x={x} y={extremeLabelY(kind, y, valuePlot)} textAnchor={anchor}>
                        {formatY(values[i] ?? 0)}
                      </text>
                    ) : null}
                  </g>
                );
              })
            : null}

          {showEndDot ? (
            <g>
              <circle className="end-halo" cx={endX} cy={endY} r={6} />
              <circle className="end-dot" cx={endX} cy={endY} r={3} />
            </g>
          ) : null}

          {activeX !== undefined && activeY !== undefined ? (
            <g>
              <line className="crosshair" x1={activeX} x2={activeX} y1={valuePlot.top} y2={scales.plot.bottom} />
              {showFocusDot ? <circle className="focus-dot" cx={activeX} cy={activeY} r={4} /> : null}
            </g>
          ) : null}
        </g>
      </svg>

      {/* Always mounted so screen readers keep it as a live region; only the content changes. */}
      <div
        ref={tipRef}
        className="ui-tooltip"
        aria-live="polite"
        data-active={tipActive}
        style={tipPosition ? { left: tipPosition.left, top: tipPosition.top } : undefined}
      >
        {tipActive && tooltip && activePoint !== undefined && activeIndex !== null ? tooltip(activePoint, activeIndex) : null}
      </div>
    </div>
  );
}
