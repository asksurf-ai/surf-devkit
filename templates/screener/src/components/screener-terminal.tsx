'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell, MetaFooter, type Freshness } from '@/components/shell/app-shell';
import { Panel } from '@/components/ui/panel';
import { Segmented } from '@/components/ui/segmented';
import { StaleBanner } from '@/components/ui/state-panel';
import { SURF_REQUEST_HEADER, type ApiSuccess, type SafeApiError } from '@/lib/api-types';
import {
  DEFAULT_VISIBLE_COLUMNS,
  screenerBreadth,
  screenerConclusion,
  toggleColumnVisibility,
  type ScreenerColumnKey,
} from '@/lib/screener-summary';
import {
  SCREENER_API_PATH,
  SCREENER_CATEGORIES,
  SCREENER_REQUEST_TAG,
  SCREENER_UNIVERSE_SIZE,
  type ScreenerApiResponse,
  type ScreenerCategory,
  type ScreenerData,
} from '@/lib/screener-types';
import {
  CATEGORY_LABELS,
  INITIAL_SORT,
  applyScreenerFilters,
  createScreenerHttpError,
  createScreenerNetworkError,
  formatCompactUsd,
  isSafeApiError,
  sortScreenerRows,
  type DirectionFilter,
  type MarketCapTier,
  type MinVolumeTier,
  type ScreenerFilters,
  type SortDirection,
  type SortField,
  type SortState,
} from '@/lib/screener-ui';
import type { SortState as TableSortState } from '@/lib/ui/table-sort';
import { ScreenerHeatmap } from './screener-heatmap';
import { ScreenerTable } from './screener-table';

const DEFAULT_FILTERS: ScreenerFilters = {
  query: '',
  direction: 'all',
  mcapTier: 'all',
  minVolume: 'all',
};

const DIRECTION_OPTIONS: ReadonlyArray<{ value: DirectionFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'gainers', label: 'Gainers' },
  { value: 'losers', label: 'Losers' },
];

const SORT_OPTIONS: ReadonlyArray<{ value: `${SortField}:${SortDirection}`; label: string }> = [
  { value: 'rank:asc', label: 'Sort: Rank ↑' },
  { value: 'rank:desc', label: 'Sort: Rank ↓' },
  { value: 'change24hPct:desc', label: 'Sort: 24h % ↓' },
  { value: 'change24hPct:asc', label: 'Sort: 24h % ↑' },
  { value: 'marketCapUsd:desc', label: 'Sort: Market Cap ↓' },
  { value: 'volume24hUsd:desc', label: 'Sort: 24h Vol ↓' },
  { value: 'priceUsd:desc', label: 'Sort: Price ↓' },
  { value: 'symbol:asc', label: 'Sort: Asset A–Z' },
  { value: 'volToMcap:desc', label: 'Sort: Vol / MCap ↓' },
  { value: 'fdvUsd:desc', label: 'Sort: FDV ↓' },
];

const SORT_FIELD_LABELS: Record<SortField, string> = {
  rank: 'Rank',
  symbol: 'Asset',
  priceUsd: 'Price',
  change24hPct: '24h %',
  marketCapUsd: 'Market Cap',
  volume24hUsd: '24h Vol',
  volToMcap: 'Vol / MCap',
  fdvUsd: 'FDV',
  circulatingSupply: 'Circ. Supply',
  maxSupply: 'Max Supply',
};

const TOGGLEABLE_COLUMNS: ReadonlyArray<{ key: ScreenerColumnKey; label: string }> = [
  { key: 'rank', label: '# Rank' },
  { key: 'marketCapUsd', label: 'Market Cap' },
  { key: 'volume24hUsd', label: '24h Vol' },
  { key: 'range24h', label: '24h Range' },
  { key: 'volToMcap', label: 'Vol / MCap' },
  { key: 'fdvUsd', label: 'FDV' },
  { key: 'circulatingSupply', label: 'Circ. Supply' },
  { key: 'maxSupply', label: 'Max Supply' },
];

export function ScreenerTerminal() {
  const [category, setCategory] = useState<ScreenerCategory | 'ALL'>('ALL');
  const [response, setResponse] = useState<ApiSuccess<ScreenerData> | null>(null);
  const [error, setError] = useState<SafeApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [filters, setFilters] = useState<ScreenerFilters>(DEFAULT_FILTERS);
  const [sort, setSort] = useState<SortState>(INITIAL_SORT);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [heatmapOpen, setHeatmapOpen] = useState(true);
  const [visibleColumns, setVisibleColumns] = useState<ScreenerColumnKey[]>([
    ...DEFAULT_VISIBLE_COLUMNS,
  ]);
  const [columnsMenuOpen, setColumnsMenuOpen] = useState(false);

  const columnsMenuRef = useRef<HTMLDivElement | null>(null);
  const columnsBtnRef = useRef<HTMLButtonElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    if (!columnsMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (columnsMenuRef.current && !columnsMenuRef.current.contains(event.target as Node)) {
        setColumnsMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setColumnsMenuOpen(false);
        columnsBtnRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [columnsMenuOpen]);

  const loadScreener = useCallback(
    async (targetCategory: ScreenerCategory | 'ALL', forceRefresh: boolean) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqId = ++reqIdRef.current;

      if (forceRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams();
        if (targetCategory !== 'ALL') params.set('category', targetCategory);
        if (forceRefresh) params.set('refresh', '1');
        const qs = params.toString();
        const url = qs ? `${SCREENER_API_PATH}?${qs}` : SCREENER_API_PATH;

        const res = await fetch(url, {
          method: 'GET',
          cache: 'no-store',
          headers: {
            Accept: 'application/json',
            [SURF_REQUEST_HEADER]: SCREENER_REQUEST_TAG,
          },
          signal: controller.signal,
        });

        const payload = (await res.json().catch(() => null)) as ScreenerApiResponse | null;
        if (controller.signal.aborted || reqId !== reqIdRef.current) return;

        if (payload && payload.ok === true && payload.data) {
          setResponse(payload);
          setError(null);
          setSelectedKey(null);
        } else if (payload && payload.ok === false && isSafeApiError(payload.error)) {
          setError(payload.error);
        } else {
          setError(createScreenerHttpError(res.status));
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (reqId !== reqIdRef.current) return;
        setError(createScreenerNetworkError());
      } finally {
        if (!controller.signal.aborted && reqId === reqIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    setResponse(null);
    setSelectedKey(null);
    void loadScreener(category, false);
    return () => abortRef.current?.abort();
  }, [category, loadScreener]);

  const refresh = useCallback(() => void loadScreener(category, true), [category, loadScreener]);

  const expectedCategory: ScreenerCategory | null = category === 'ALL' ? null : category;
  const activeResponse =
    response && response.data.category === expectedCategory ? response : null;
  const rawRows = useMemo(() => activeResponse?.data.rows ?? [], [activeResponse]);

  const filteredRows = useMemo(
    () => applyScreenerFilters(rawRows, filters),
    [rawRows, filters],
  );

  // DataTable sorts rows when the active sort column is rendered; only pre-sort
  // here when the toolbar selects a column currently hidden by the Columns panel.
  const sortColumnVisible = visibleColumns.includes(sort.field);
  const tableRows = useMemo(
    () => (sortColumnVisible ? filteredRows : sortScreenerRows(filteredRows, sort.field, sort.direction)),
    [filteredRows, sort, sortColumnVisible],
  );

  const breadth = useMemo(() => screenerBreadth(filteredRows), [filteredRows]);
  const sentence = useMemo(() => screenerConclusion(filteredRows), [filteredRows]);

  const handleTableSortChange = useCallback((next: TableSortState) => {
    setSort({ field: next.key as SortField, direction: next.direction });
  }, []);

  const hasActiveFilters =
    filters.query.trim() !== '' ||
    filters.direction !== 'all' ||
    filters.mcapTier !== 'all' ||
    filters.minVolume !== 'all';

  const resetFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
    setSelectedKey(null);
  }, []);

  const columnsChanged =
    visibleColumns.length !== DEFAULT_VISIBLE_COLUMNS.length ||
    visibleColumns.some((k, i) => k !== DEFAULT_VISIBLE_COLUMNS[i]);

  const sortSelectValue = `${sort.field}:${sort.direction}`;
  const hasCurrentSortOption = SORT_OPTIONS.some((opt) => opt.value === sortSelectValue);

  const freshness: Freshness =
    loading && !activeResponse
      ? { status: 'loading' }
      : activeResponse && error
        ? { status: 'stale', fetchedAt: activeResponse.fetchedAt }
        : activeResponse
          ? {
              status: 'live',
              fetchedAt: activeResponse.fetchedAt,
              cacheTtlMs: activeResponse.cacheTtlMs,
            }
          : { status: 'unavailable' };

  return (
    <AppShell
      appName="Screener"
      crumb={
        category === 'ALL'
          ? `Top ${SCREENER_UNIVERSE_SIZE} · all categories`
          : `Top ${SCREENER_UNIVERSE_SIZE} · ${CATEGORY_LABELS[category]}`
      }
      freshness={freshness}
      onRefresh={refresh}
      refreshing={refreshing}
      refreshDisabled={loading}
    >
      {activeResponse && error ? (
        <StaleBanner
          shownAt={activeResponse.fetchedAt}
          error={error}
          onRetry={refresh}
          retrying={refreshing}
        />
      ) : null}

      <Panel label="Market screener" className="screener-panel">
        <div className="screener-summary">
          <div className="screener-summary-main">
            {sentence ? <p className="ui-conclusion">{sentence}</p> : null}
            {activeResponse && filteredRows.length > 0 ? (
              <div className="screener-summary-meta">
                <span>
                  Shown <b>{filteredRows.length} / {rawRows.length}</b>
                </span>
                <span>
                  MCap <b>{formatCompactUsd(breadth.totalMarketCapUsd)}</b>
                </span>
                <span>
                  24h Vol <b>{formatCompactUsd(breadth.totalVolume24hUsd)}</b>
                </span>
              </div>
            ) : (
              <div className="screener-summary-meta">
                <span>
                  Top {SCREENER_UNIVERSE_SIZE} by market cap ·{' '}
                  {category === 'ALL' ? 'All categories' : CATEGORY_LABELS[category]}
                </span>
              </div>
            )}
          </div>

          <div className="screener-summary-actions">
            {selectedKey ? (
              <button type="button" className="ui-button" onClick={() => setSelectedKey(null)}>
                Clear selection
              </button>
            ) : null}
            {rawRows.length > 0 ? (
              <button
                type="button"
                className="ui-button"
                aria-expanded={heatmapOpen}
                onClick={() => setHeatmapOpen((open) => !open)}
              >
                {heatmapOpen ? 'Hide heatmap' : 'Show heatmap'}
              </button>
            ) : null}
          </div>
        </div>

        {heatmapOpen && (loading || rawRows.length > 0) ? (
          <ScreenerHeatmap
            rows={filteredRows}
            loading={loading || (refreshing && !activeResponse)}
            selectedKey={selectedKey}
            onSelectRow={setSelectedKey}
          />
        ) : null}

        <div className="screener-toolbar" role="region" aria-label="Filters and sorting">
          <input
            type="search"
            className="ui-input screener-input"
            data-size="sm"
            aria-label="Filter by symbol or name"
            placeholder="Filter symbol or name…"
            value={filters.query}
            onChange={(e) => setFilters((prev) => ({ ...prev, query: e.target.value }))}
          />

          <select
            className="ui-select"
            data-size="sm"
            aria-label="Sector category"
            value={category}
            onChange={(e) => setCategory(e.target.value as ScreenerCategory | 'ALL')}
          >
            <option value="ALL">All categories</option>
            {SCREENER_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {CATEGORY_LABELS[cat]}
              </option>
            ))}
          </select>

          <Segmented
            label="24h direction"
            value={filters.direction}
            onChange={(direction) => setFilters((prev) => ({ ...prev, direction }))}
            options={DIRECTION_OPTIONS}
          />

          <select
            className="ui-select"
            data-size="sm"
            aria-label="Market cap tier"
            value={filters.mcapTier}
            onChange={(e) =>
              setFilters((prev) => ({ ...prev, mcapTier: e.target.value as MarketCapTier }))
            }
          >
            <option value="all">MCap: Any</option>
            <option value="mega">Mega ≥ $10B</option>
            <option value="large">Large $1B–$10B</option>
            <option value="mid">Mid $100M–$1B</option>
            <option value="small">Small &lt; $100M</option>
          </select>

          <select
            className="ui-select"
            data-size="sm"
            aria-label="Minimum 24h volume"
            value={filters.minVolume}
            onChange={(e) =>
              setFilters((prev) => ({ ...prev, minVolume: e.target.value as MinVolumeTier }))
            }
          >
            <option value="all">24h Vol: Any</option>
            <option value="10m">Vol ≥ $10M</option>
            <option value="100m">Vol ≥ $100M</option>
            <option value="1b">Vol ≥ $1B</option>
          </select>

          <select
            className="ui-select"
            data-size="sm"
            aria-label="Sort by"
            value={sortSelectValue}
            onChange={(e) => {
              const [field, direction] = e.target.value.split(':') as [SortField, SortDirection];
              setSort({ field, direction });
            }}
          >
            {!hasCurrentSortOption ? (
              <option value={sortSelectValue}>
                Sort: {SORT_FIELD_LABELS[sort.field]} {sort.direction === 'asc' ? '↑' : '↓'}
              </option>
            ) : null}
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <div
            className="ui-popover-anchor screener-columns-wrap"
            ref={columnsMenuRef}
            onBlur={(event) => {
              if (columnsMenuOpen && !columnsMenuRef.current?.contains(event.relatedTarget as Node | null)) {
                setColumnsMenuOpen(false);
              }
            }}
          >
            <button
              ref={columnsBtnRef}
              type="button"
              className="ui-button screener-columns-btn"
              aria-expanded={columnsMenuOpen}
              aria-controls="screener-columns-panel"
              onClick={() => setColumnsMenuOpen((open) => !open)}
            >
              Columns ({visibleColumns.length})
            </button>
            {columnsMenuOpen ? (
              <div
                id="screener-columns-panel"
                className="ui-popover"
                role="group"
                aria-label="Visible table columns"
              >
                {TOGGLEABLE_COLUMNS.map((col) => (
                  <label key={col.key} className="ui-popover-item">
                    <input
                      type="checkbox"
                      checked={visibleColumns.includes(col.key)}
                      onChange={() =>
                        setVisibleColumns((prev) => toggleColumnVisibility(prev, col.key))
                      }
                    />
                    <span>{col.label}</span>
                  </label>
                ))}
                {columnsChanged ? (
                  <div className="screener-columns-reset">
                    <button
                      type="button"
                      className="ui-button screener-columns-btn"
                      onClick={() => setVisibleColumns([...DEFAULT_VISIBLE_COLUMNS])}
                    >
                      Reset defaults
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {hasActiveFilters ? (
            <button type="button" className="ui-button screener-columns-btn" onClick={resetFilters}>
              Reset
            </button>
          ) : null}
        </div>

        <ScreenerTable
          rows={tableRows}
          totalCount={rawRows.length}
          loading={loading || (refreshing && !activeResponse)}
          error={error}
          sort={sort}
          visibleColumns={visibleColumns}
          selectedKey={selectedKey}
          hasActiveFilters={hasActiveFilters}
          retrying={refreshing}
          onSortChange={handleTableSortChange}
          onSelectRow={setSelectedKey}
          onResetFilters={resetFilters}
          onRetry={refresh}
        />

        <MetaFooter
          source={activeResponse?.source ?? 'Surf Market Ranking API'}
          authModeHint={activeResponse?.authModeHint}
          fetchedAt={activeResponse?.fetchedAt}
          cached={activeResponse?.cached}
        >
          {activeResponse ? (
            <>
              <span>
                {filteredRows.length} / {rawRows.length} shown
              </span>
              {activeResponse.data.droppedInvalidRows > 0 ? (
                <span>
                  {activeResponse.data.droppedInvalidRows} invalid{' '}
                  {activeResponse.data.droppedInvalidRows === 1 ? 'row' : 'rows'} skipped
                </span>
              ) : null}
            </>
          ) : null}
        </MetaFooter>
      </Panel>
    </AppShell>
  );
}
