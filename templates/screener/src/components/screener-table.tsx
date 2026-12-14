'use client';

import type { ScreenerRow } from '@/lib/screener-types';
import {
  computeVolToMcap,
  formatCompactUsd,
  formatPriceUsd,
  formatRatioPct,
  formatSignedPct,
  rowKey,
  tokenMonogram,
  type SortDirection,
  type SortField,
} from '@/lib/screener-ui';

interface ScreenerTableProps {
  rows: readonly ScreenerRow[];
  totalCount: number;
  loading: boolean;
  /** The last /api/screener request failed; the error banner above says why. */
  failed: boolean;
  sortField: SortField;
  sortDirection: SortDirection;
  selectedKey: string | null;
  hasActiveFilters: boolean;
  onSort: (field: SortField) => void;
  onSelectRow: (key: string | null) => void;
  onResetFilters: () => void;
}

interface ColumnDef {
  field: SortField;
  label: string;
  numeric: boolean;
}

const COLUMNS: readonly ColumnDef[] = [
  { field: 'rank', label: '#', numeric: false },
  { field: 'symbol', label: 'Asset', numeric: false },
  { field: 'priceUsd', label: 'Price', numeric: true },
  { field: 'change24hPct', label: '24h %', numeric: true },
  { field: 'marketCapUsd', label: 'Market Cap', numeric: true },
  { field: 'volume24hUsd', label: '24h Vol', numeric: true },
  { field: 'volToMcap', label: 'Vol / MCap', numeric: true },
  { field: 'fdvUsd', label: 'FDV', numeric: true },
];

export function ScreenerTable({
  rows,
  totalCount,
  loading,
  failed,
  sortField,
  sortDirection,
  selectedKey,
  hasActiveFilters,
  onSort,
  onSelectRow,
  onResetFilters,
}: ScreenerTableProps) {
  return (
    <section className="desk-panel" aria-label="Screener results table">
      <div className="panel-head">
        <h2 className="panel-title">
          <span>Market Table</span>
          <span className="pill mono">
            {rows.length} / {totalCount} shown
          </span>
        </h2>
        <div className="panel-meta mono">
          {selectedKey ? (
            <button type="button" className="reset-link" onClick={() => onSelectRow(null)}>
              Clear row selection
            </button>
          ) : (
            <span>Click column headers to sort · 24h range shown inline</span>
          )}
        </div>
      </div>

      {loading && totalCount === 0 ? (
        <div className="panel-empty">
          <div className="skeleton" style={{ width: '100%', height: 280 }} />
          <p className="panel-empty-desc mono">Loading top 100 market ranking from /api/screener…</p>
        </div>
      ) : failed && totalCount === 0 ? (
        <div className="panel-empty">
          <p className="panel-empty-title">Ranking unavailable</p>
          <p className="panel-empty-desc">
            The request to /api/screener failed. The banner above has the reason and a retry
            when one can help.
          </p>
        </div>
      ) : rows.length === 0 ? (
        <div className="panel-empty">
          <p className="panel-empty-title">
            {hasActiveFilters ? 'No assets match current filters' : 'No ranking rows returned'}
          </p>
          <p className="panel-empty-desc">
            {hasActiveFilters
              ? 'Relax your search, direction, market-cap tier, or volume floor to see matching assets.'
              : 'The upstream snapshot returned an empty category list.'}
          </p>
          {hasActiveFilters ? (
            <button type="button" className="refresh-btn" onClick={onResetFilters}>
              Reset filters
            </button>
          ) : null}
        </div>
      ) : (
        <div className="table-scroll">
          <table className="screener-table">
            <thead>
              <tr>
                {COLUMNS.map((col) => {
                  const isActive = sortField === col.field;
                  const ariaSort = isActive
                    ? sortDirection === 'asc'
                      ? 'ascending'
                      : 'descending'
                    : 'none';
                  return (
                    <th
                      key={col.field}
                      scope="col"
                      className={col.numeric ? 'num' : undefined}
                      aria-sort={ariaSort}
                    >
                      <button
                        type="button"
                        className={`sort-btn${isActive ? ' active' : ''}`}
                        onClick={() => onSort(col.field)}
                      >
                        <span>{col.label}</span>
                        <span aria-hidden="true">
                          {isActive ? (sortDirection === 'asc' ? '▲' : '▼') : '⇅'}
                        </span>
                      </button>
                    </th>
                  );
                })}
                <th scope="col" className="num">
                  <span className="sort-btn" style={{ cursor: 'default' }}>
                    24h Range
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const key = rowKey(row);
                const isSelected = selectedKey === key;
                const volRatio = computeVolToMcap(row);
                const volBarPct = volRatio !== null ? Math.min(100, volRatio * 200) : 0;
                const rangeSpan = row.high24hUsd - row.low24hUsd;
                const rangePos =
                  rangeSpan > 0
                    ? Math.max(0, Math.min(100, ((row.priceUsd - row.low24hUsd) / rangeSpan) * 100))
                    : 50;
                const deltaClass =
                  row.change24hPct > 0 ? 'up' : row.change24hPct < 0 ? 'down' : 'neutral';

                return (
                  <tr
                    key={key}
                    className={isSelected ? 'selected' : undefined}
                    onClick={() => onSelectRow(isSelected ? null : key)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td className="mono" style={{ color: 'var(--text-muted)' }}>
                      {row.rank}
                    </td>
                    <td>
                      <div className="asset-cell">
                        <span className="token-monogram mono" aria-hidden="true">
                          {tokenMonogram(row.symbol)}
                        </span>
                        <div>
                          <span className="token-sym mono">{row.symbol}</span>
                          <span className="token-name">{row.name}</span>
                        </div>
                      </div>
                    </td>
                    <td className="num mono">{formatPriceUsd(row.priceUsd)}</td>
                    <td className="num mono">
                      <span className={`delta-text ${deltaClass}`}>
                        {formatSignedPct(row.change24hPct)}
                      </span>
                    </td>
                    <td className="num mono">{formatCompactUsd(row.marketCapUsd)}</td>
                    <td className="num mono">{formatCompactUsd(row.volume24hUsd)}</td>
                    <td className="num mono">
                      <span className="vol-ratio-bar">
                        <span>{formatRatioPct(volRatio)}</span>
                        <span className="mini-bar-track" aria-hidden="true">
                          <span className="mini-bar-fill" style={{ width: `${volBarPct}%` }} />
                        </span>
                      </span>
                    </td>
                    <td className="num mono" style={{ color: 'var(--text-secondary)' }}>
                      {formatCompactUsd(row.fdvUsd)}
                    </td>
                    <td className="num mono">
                      <span
                        className="vol-ratio-bar"
                        title={`24h Low ${formatPriceUsd(row.low24hUsd)} · High ${formatPriceUsd(row.high24hUsd)}`}
                      >
                        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {formatPriceUsd(row.low24hUsd)}
                        </span>
                        <span className="mini-bar-track" aria-hidden="true">
                          <span
                            className="mini-bar-fill"
                            style={{
                              width: `${rangePos}%`,
                              background:
                                row.change24hPct >= 0 ? 'var(--up)' : 'var(--down)',
                            }}
                          />
                        </span>
                        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {formatPriceUsd(row.high24hUsd)}
                        </span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
