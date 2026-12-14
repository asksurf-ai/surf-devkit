'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Delta } from '@/components/ui/delta';
import { Skeleton } from '@/components/ui/state-panel';
import type { ScreenerRow } from '@/lib/screener-types';
import {
  computeHeatmapRects,
  formatCompactUsd,
  formatPriceUsd,
  formatSignedPct,
  rowKey,
} from '@/lib/screener-ui';

interface ScreenerHeatmapProps {
  rows: readonly ScreenerRow[];
  loading: boolean;
  selectedKey: string | null;
  onSelectRow: (key: string | null) => void;
}

const DESKTOP_HEIGHT = 152;
const MOBILE_HEIGHT = 128;

export function ScreenerHeatmap({
  rows,
  loading,
  selectedKey,
  onSelectRow,
}: ScreenerHeatmapProps) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const tileRefs = useRef<Array<SVGGElement | null>>([]);
  const [width, setWidth] = useState(960);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [focusedIndex, setFocusedIndex] = useState(0);

  useEffect(() => {
    const node = bodyRef.current;
    if (!node) return;
    const measure = () => {
      const style = getComputedStyle(node);
      const pad = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      setWidth(Math.max(280, Math.floor(node.getBoundingClientRect().width - pad)));
    };
    measure();
    const obs = new ResizeObserver(measure);
    obs.observe(node);
    return () => obs.disconnect();
  }, []);

  const height = width < 560 ? MOBILE_HEIGHT : DESKTOP_HEIGHT;
  const rects = useMemo(() => computeHeatmapRects(rows, width, height, 24), [rows, width, height]);

  const inspectedRow = useMemo(() => {
    const targetKey = hoveredKey ?? selectedKey;
    if (!targetKey) return null;
    return rects.find((r) => rowKey(r.row) === targetKey)?.row ?? null;
  }, [hoveredKey, rects, selectedKey]);

  const safeFocusIndex = rects.length > 0 ? Math.min(focusedIndex, rects.length - 1) : 0;

  const focusTile = (nextIndex: number) => {
    if (rects.length === 0) return;
    const clamped = Math.max(0, Math.min(rects.length - 1, nextIndex));
    setFocusedIndex(clamped);
    tileRefs.current[clamped]?.focus();
  };

  return (
    <div className="screener-heatmap" role="group" aria-label="Market-cap heatmap">
      <div className="screener-heatmap-head">
        <span>{rows.length > 0 ? `Top ${Math.min(24, rows.length)} by market cap` : 'Market-cap heatmap'}</span>
        <span className="ui-spacer" />
        {inspectedRow ? (
          <span>
            <b>{inspectedRow.symbol}</b> {inspectedRow.name} · {formatPriceUsd(inspectedRow.priceUsd)}{' '}
            · <Delta value={inspectedRow.change24hPct} /> · MCap{' '}
            {formatCompactUsd(inspectedRow.marketCapUsd)} · Vol{' '}
            {formatCompactUsd(inspectedRow.volume24hUsd)}
          </span>
        ) : (
          <span className="screener-legend">
            <span>24h:</span>
            <span className="screener-swatch" data-tier="down-3" title="≤ −6%" />
            <span className="screener-swatch" data-tier="down-2" title="−2% to −6%" />
            <span className="screener-swatch" data-tier="down-1" title="−0.25% to −2%" />
            <span className="screener-swatch" data-tier="flat" title="Flat" />
            <span className="screener-swatch" data-tier="up-1" title="+0.25% to +2%" />
            <span className="screener-swatch" data-tier="up-2" title="+2% to +6%" />
            <span className="screener-swatch" data-tier="up-3" title="≥ +6%" />
          </span>
        )}
      </div>

      <div className="screener-heatmap-body" ref={bodyRef}>
        {loading && rows.length === 0 ? (
          <Skeleton height={height} />
        ) : rects.length === 0 ? (
          <div className="ui-label">No assets match the current filters.</div>
        ) : (
          <svg
            className="screener-heatmap-svg"
            viewBox={`0 0 ${width} ${height}`}
            aria-label={`Market-cap heatmap of ${rects.length} assets colored by 24-hour change. Use arrow keys to move between tiles.`}
          >
            {rects.map((rect, index) => {
              const key = rowKey(rect.row);
              const isSelected = selectedKey === key;
              const showSymbol = rect.w >= 44 && rect.h >= 22;
              const showChange = rect.w >= 58 && rect.h >= 40;
              const fontSize = rect.w >= 110 && rect.h >= 60 ? 13 : rect.w >= 68 ? 11.5 : 10;
              const maxChars = Math.max(3, Math.floor((rect.w - 10) / (fontSize * 0.66)));
              const symLabel =
                rect.row.symbol.length > maxChars
                  ? `${rect.row.symbol.slice(0, maxChars - 1)}…`
                  : rect.row.symbol;

              return (
                <g
                  key={key}
                  ref={(el) => {
                    tileRefs.current[index] = el;
                  }}
                  className="screener-tile"
                  role="button"
                  tabIndex={index === safeFocusIndex ? 0 : -1}
                  aria-pressed={isSelected}
                  aria-label={`${rect.row.symbol} ${rect.row.name}: ${formatPriceUsd(rect.row.priceUsd)}, 24h ${formatSignedPct(rect.row.change24hPct)}, market cap ${formatCompactUsd(rect.row.marketCapUsd)}`}
                  onMouseEnter={() => setHoveredKey(key)}
                  onMouseLeave={() => setHoveredKey((prev) => (prev === key ? null : prev))}
                  onFocus={() => {
                    setFocusedIndex(index);
                    setHoveredKey(key);
                  }}
                  onBlur={() => setHoveredKey((prev) => (prev === key ? null : prev))}
                  onClick={() => {
                    setFocusedIndex(index);
                    onSelectRow(isSelected ? null : key);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectRow(isSelected ? null : key);
                    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      focusTile(index + 1);
                    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      focusTile(index - 1);
                    } else if (e.key === 'Home') {
                      e.preventDefault();
                      focusTile(0);
                    } else if (e.key === 'End') {
                      e.preventDefault();
                      focusTile(rects.length - 1);
                    }
                  }}
                >
                  <rect
                    className="screener-tile-rect"
                    data-tier={rect.tier}
                    x={rect.x}
                    y={rect.y}
                    width={rect.w}
                    height={rect.h}
                    rx={3}
                  />
                  {showSymbol ? (
                    <text
                      className="screener-tile-sym"
                      x={rect.x + rect.w / 2}
                      y={rect.y + rect.h / 2 + (showChange ? -3 : 4)}
                      textAnchor="middle"
                      fontSize={fontSize}
                    >
                      {symLabel}
                    </text>
                  ) : null}
                  {showChange ? (
                    <text
                      className="screener-tile-chg"
                      x={rect.x + rect.w / 2}
                      y={rect.y + rect.h / 2 + 12}
                      textAnchor="middle"
                    >
                      {formatSignedPct(rect.row.change24hPct)}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}
