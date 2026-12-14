'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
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

const HEATMAP_HEIGHT = 230;

export function ScreenerHeatmap({
  rows,
  loading,
  selectedKey,
  onSelectRow,
}: ScreenerHeatmapProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(960);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const measure = () => {
      setWidth(Math.max(300, Math.floor(node.getBoundingClientRect().width - 24)));
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const obs = new ResizeObserver(measure);
      obs.observe(node);
      return () => obs.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const rects = useMemo(
    () => computeHeatmapRects(rows, width, HEATMAP_HEIGHT, 24),
    [rows, width],
  );

  const inspectedRow = useMemo(() => {
    const targetKey = hoveredKey ?? selectedKey;
    if (!targetKey) return null;
    return rects.find((r) => rowKey(r.row) === targetKey)?.row ?? null;
  }, [hoveredKey, rects, selectedKey]);

  return (
    <section className="desk-panel" aria-label="Market cap heatmap">
      <div className="panel-head">
        <h2 className="panel-title">
          <span>Market-Cap Heatmap</span>
          <span className="pill mono">Top {Math.min(24, rows.length)} filtered</span>
        </h2>

        <div className="panel-meta mono">
          {inspectedRow ? (
            <span>
              <strong>{inspectedRow.symbol}</strong> ({inspectedRow.name}) ·{' '}
              {formatPriceUsd(inspectedRow.priceUsd)} ·{' '}
              <span
                className={`delta-text ${
                  inspectedRow.change24hPct > 0
                    ? 'up'
                    : inspectedRow.change24hPct < 0
                      ? 'down'
                      : 'neutral'
                }`}
              >
                {formatSignedPct(inspectedRow.change24hPct)}
              </span>{' '}
              · MCap {formatCompactUsd(inspectedRow.marketCapUsd)} · Vol{' '}
              {formatCompactUsd(inspectedRow.volume24hUsd)}
            </span>
          ) : (
            <span className="heatmap-legend">
              <span>24h Move:</span>
              <span className="legend-swatch" style={{ background: '#b8252b' }} />
              <span>-12%</span>
              <span className="legend-swatch" style={{ background: '#1e232d' }} />
              <span>0%</span>
              <span className="legend-swatch" style={{ background: '#0e965e' }} />
              <span>+12%</span>
              <span>· Click tile to focus row</span>
            </span>
          )}
        </div>
      </div>

      <div className="heatmap-wrap" ref={wrapRef}>
        {loading && rows.length === 0 ? (
          <div className="skeleton" style={{ width: '100%', height: HEATMAP_HEIGHT }} />
        ) : rects.length === 0 ? (
          <div className="panel-empty">
            <p className="panel-empty-title">No assets to map</p>
            <p className="panel-empty-desc">
              Adjust filters or reload the ranking snapshot to populate the heatmap.
            </p>
          </div>
        ) : (
          <svg
            className="heatmap-svg"
            viewBox={`0 0 ${width} ${HEATMAP_HEIGHT}`}
            role="group"
            aria-label={`Interactive heatmap of ${rects.length} assets sized by market capitalization and colored by 24-hour change`}
          >
            {rects.map((rect) => {
              const key = rowKey(rect.row);
              const isSelected = selectedKey === key;
              const isHovered = hoveredKey === key;
              const showSymbol = rect.w >= 46 && rect.h >= 24;
              const showChange = rect.w >= 64 && rect.h >= 44;
              const showMcap = rect.w >= 98 && rect.h >= 64;
              const fontSize = rect.w >= 130 && rect.h >= 72 ? 14 : rect.w >= 72 ? 12 : 10.5;

              return (
                <g
                  key={key}
                  className="heatmap-tile"
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  aria-label={`${rect.row.symbol} ${rect.row.name}: ${formatPriceUsd(rect.row.priceUsd)}, 24h ${formatSignedPct(rect.row.change24hPct)}, market cap ${formatCompactUsd(rect.row.marketCapUsd)}`}
                  onMouseEnter={() => setHoveredKey(key)}
                  onMouseLeave={() => setHoveredKey((prev) => (prev === key ? null : prev))}
                  onFocus={() => setHoveredKey(key)}
                  onBlur={() => setHoveredKey((prev) => (prev === key ? null : prev))}
                  onClick={() => onSelectRow(isSelected ? null : key)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectRow(isSelected ? null : key);
                    }
                  }}
                >
                  <rect
                    x={rect.x}
                    y={rect.y}
                    width={rect.w}
                    height={rect.h}
                    rx={3}
                    fill={rect.fill}
                    stroke={isSelected ? '#f59e0b' : isHovered ? '#eceff4' : rect.stroke}
                    strokeWidth={isSelected ? 2 : 1}
                  />
                  {showSymbol ? (
                    <text
                      x={rect.x + rect.w / 2}
                      y={rect.y + rect.h / 2 - (showChange ? (showMcap ? 10 : 4) : -4)}
                      textAnchor="middle"
                      fill="#f8fafc"
                      fontSize={fontSize}
                      fontWeight="700"
                      fontFamily="var(--font-mono)"
                    >
                      {rect.row.symbol}
                    </text>
                  ) : null}
                  {showChange ? (
                    <text
                      x={rect.x + rect.w / 2}
                      y={rect.y + rect.h / 2 + (showMcap ? 7 : 12)}
                      textAnchor="middle"
                      fill="rgba(248, 250, 252, 0.9)"
                      fontSize="11"
                      fontFamily="var(--font-mono)"
                    >
                      {formatSignedPct(rect.row.change24hPct)}
                    </text>
                  ) : null}
                  {showMcap ? (
                    <text
                      x={rect.x + rect.w / 2}
                      y={rect.y + rect.h / 2 + 23}
                      textAnchor="middle"
                      fill="rgba(226, 232, 240, 0.72)"
                      fontSize="10"
                      fontFamily="var(--font-mono)"
                    >
                      {formatCompactUsd(rect.row.marketCapUsd)}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </section>
  );
}
