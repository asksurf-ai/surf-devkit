'use client';

import { useMemo } from 'react';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { Delta } from '@/components/ui/delta';
import { StatePanel } from '@/components/ui/state-panel';
import type { SafeApiError } from '@/lib/api-types';
import type { ScreenerColumnKey } from '@/lib/screener-summary';
import type { ScreenerRow } from '@/lib/screener-types';
import {
  computeVolToMcap,
  formatCompactUsd,
  formatPriceUsd,
  formatRatioPct,
  rowKey,
  tokenMonogram,
  type SortState,
} from '@/lib/screener-ui';
import { rangePosition } from '@/lib/ui/conclusion';
import { formatCompact } from '@/lib/ui/format';
import type { SortState as TableSortState } from '@/lib/ui/table-sort';

interface ScreenerTableProps {
  rows: readonly ScreenerRow[];
  totalCount: number;
  loading: boolean;
  error: SafeApiError | null;
  sort: SortState;
  visibleColumns: readonly ScreenerColumnKey[];
  selectedKey: string | null;
  hasActiveFilters: boolean;
  retrying: boolean;
  onSortChange: (next: TableSortState) => void;
  onSelectRow: (key: string | null) => void;
  onResetFilters: () => void;
  onRetry: () => void;
}

const ALL_COLUMNS: Record<ScreenerColumnKey, DataTableColumn<ScreenerRow>> = {
  rank: {
    key: 'rank',
    header: '#',
    align: 'left',
    firstSort: 'asc',
    hideOnMobile: true,
    sortValue: (row) => row.rank,
    cell: (row) => <span className="ui-label">{row.rank}</span>,
  },
  symbol: {
    key: 'symbol',
    header: 'Asset',
    align: 'left',
    firstSort: 'asc',
    sortValue: (row) => row.symbol,
    cell: (row) => (
      <div className="screener-asset">
        <span className="screener-monogram" aria-hidden="true">
          {tokenMonogram(row.symbol)}
        </span>
        <span className="screener-asset-text">
          <span className="screener-asset-sym">{row.symbol}</span>
          <span className="screener-asset-name">{row.name}</span>
        </span>
      </div>
    ),
  },
  priceUsd: {
    key: 'priceUsd',
    header: 'Price',
    sortValue: (row) => row.priceUsd,
    cell: (row) => formatPriceUsd(row.priceUsd),
  },
  change24hPct: {
    key: 'change24hPct',
    header: '24h',
    sortValue: (row) => row.change24hPct,
    cell: (row) => <Delta value={row.change24hPct} />,
  },
  marketCapUsd: {
    key: 'marketCapUsd',
    header: 'Market Cap',
    hideOnMobile: true,
    sortValue: (row) => row.marketCapUsd,
    cell: (row) => formatCompactUsd(row.marketCapUsd),
  },
  volume24hUsd: {
    key: 'volume24hUsd',
    header: '24h Vol',
    hideOnMobile: true,
    sortValue: (row) => row.volume24hUsd,
    cell: (row) => formatCompactUsd(row.volume24hUsd),
  },
  range24h: {
    key: 'range24h',
    header: '24h Range',
    hideOnMobile: true,
    cell: (row) => {
      const pos = rangePosition(row.priceUsd, row.low24hUsd, row.high24hUsd);
      if (pos === null) return <span className="ui-label">—</span>;
      const pct = Math.round(pos * 1000) / 10;
      const tip = `24h low ${formatPriceUsd(row.low24hUsd)} · high ${formatPriceUsd(row.high24hUsd)}`;
      return (
        <span className="screener-range-cell" title={tip}>
          <span
            className="screener-range-track"
            role="meter"
            aria-label={`24h range for ${row.symbol}`}
            aria-valuemin={row.low24hUsd}
            aria-valuemax={row.high24hUsd}
            aria-valuenow={row.priceUsd}
            aria-valuetext={`${Math.round(pos * 100)}% of 24h range (${tip})`}
          >
            <span className="screener-range-marker" style={{ left: `${pct}%` }} />
          </span>
        </span>
      );
    },
  },
  volToMcap: {
    key: 'volToMcap',
    header: 'Vol / MCap',
    hideOnMobile: true,
    sortValue: (row) => computeVolToMcap(row),
    cell: (row) => {
      const ratio = computeVolToMcap(row);
      const barPct = ratio !== null ? Math.min(100, ratio * 200) : 0;
      return (
        <span className="screener-ratio-cell">
          <span>{formatRatioPct(ratio)}</span>
          {ratio !== null ? (
            <span className="screener-ratio-track" aria-hidden="true">
              <span className="screener-ratio-fill" style={{ width: `${barPct}%` }} />
            </span>
          ) : null}
        </span>
      );
    },
  },
  fdvUsd: {
    key: 'fdvUsd',
    header: 'FDV',
    hideOnMobile: true,
    sortValue: (row) => row.fdvUsd,
    cell: (row) => <span className="ui-muted">{formatCompactUsd(row.fdvUsd)}</span>,
  },
  circulatingSupply: {
    key: 'circulatingSupply',
    header: 'Circ. Supply',
    hideOnMobile: true,
    sortValue: (row) => row.circulatingSupply,
    cell: (row) => <span className="ui-muted">{formatCompact(row.circulatingSupply)}</span>,
  },
  maxSupply: {
    key: 'maxSupply',
    header: 'Max Supply',
    hideOnMobile: true,
    sortValue: (row) => row.maxSupply,
    cell: (row) => <span className="ui-muted">{formatCompact(row.maxSupply)}</span>,
  },
};

export function ScreenerTable({
  rows,
  totalCount,
  loading,
  error,
  sort,
  visibleColumns,
  selectedKey,
  hasActiveFilters,
  retrying,
  onSortChange,
  onSelectRow,
  onResetFilters,
  onRetry,
}: ScreenerTableProps) {
  const columns = useMemo(
    () => visibleColumns.map((key) => ALL_COLUMNS[key]),
    [visibleColumns],
  );

  if (loading && totalCount === 0) {
    return <StatePanel kind="loading" label="Loading market ranking" />;
  }

  if (error && totalCount === 0) {
    return (
      <StatePanel
        kind="error"
        title="Market ranking didn’t load"
        error={error}
        onRetry={onRetry}
        retrying={retrying}
      />
    );
  }

  if (rows.length === 0) {
    return (
      <StatePanel
        kind="empty"
        title={hasActiveFilters ? 'No assets match the current filters' : 'No ranking rows returned'}
        message={
          hasActiveFilters
            ? 'Relax the search, direction, market-cap tier, or volume floor to see matching assets.'
            : 'This category returned an empty ranking list.'
        }
        actions={
          hasActiveFilters ? (
            <button type="button" className="ui-button" onClick={onResetFilters}>
              Reset filters
            </button>
          ) : undefined
        }
      />
    );
  }

  return (
    <DataTable
      caption="Market screener results"
      columns={columns}
      rows={rows}
      rowKey={rowKey}
      stickyHeader
      sort={{ key: sort.field, direction: sort.direction }}
      onSortChange={onSortChange}
      selectedRowKey={selectedKey}
      onRowClick={(row) => {
        const key = rowKey(row);
        onSelectRow(selectedKey === key ? null : key);
      }}
    />
  );
}
