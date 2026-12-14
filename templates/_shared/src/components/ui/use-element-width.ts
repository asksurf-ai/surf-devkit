'use client';

import { useEffect, useState, type RefObject } from 'react';
import { isCompactWidth } from '@/lib/ui/chart-scale';

/** Width of the element in CSS pixels, kept up to date on resize; null until it has been measured. */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setWidth(Math.floor(node.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/**
 * True when a chart in this element uses ChartFrame's compact (phone) layout.
 * Use it to size the data before rendering, e.g. fewer candles on a phone.
 * False until measured, like ChartFrame's first render.
 */
export function useCompactChart(ref: RefObject<HTMLElement | null>): boolean {
  const width = useElementWidth(ref);
  return width !== null && isCompactWidth(width);
}
