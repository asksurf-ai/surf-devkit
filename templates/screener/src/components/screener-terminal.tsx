'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SURF_REQUEST_HEADER,
  type ApiSuccess,
  type SafeApiError,
} from '@/lib/api-types';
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
  applyScreenerFilters,
  createScreenerHttpError,
  createScreenerNetworkError,
  formatAuthBillingLabel,
  formatCompactUsd,
  formatSignedPct,
  formatUtcTime,
  isSafeApiError,
  sortScreenerRows,
  type DirectionFilter,
  type MarketCapTier,
  type MinVolumeTier,
  type ScreenerFilters,
  type SortDirection,
  type SortField,
} from '@/lib/screener-ui';
import { ScreenerHeatmap } from './screener-heatmap';
import { ScreenerTable } from './screener-table';

const DEFAULT_FILTERS: ScreenerFilters = {
  query: '',
  direction: 'all',
  mcapTier: 'all',
  minVolume: 'all',
};

export function ScreenerTerminal() {
  const [category, setCategory] = useState<ScreenerCategory | 'ALL'>('ALL');
  const [response, setResponse] = useState<ApiSuccess<ScreenerData> | null>(null);
  const [error, setError] = useState<SafeApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [filters, setFilters] = useState<ScreenerFilters>(DEFAULT_FILTERS);
  const [sortField, setSortField] = useState<SortField>('rank');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef(0);

  const loadScreener = useCallback(
    async (targetCategory: ScreenerCategory | 'ALL', forceRefresh: boolean) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqId = ++reqIdRef.current;

      if (forceRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const params = new URLSearchParams();
        if (targetCategory !== 'ALL') {
          params.set('category', targetCategory);
        }
        if (forceRefresh) {
          params.set('refresh', '1');
        }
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

  const expectedCategory: ScreenerCategory | null = category === 'ALL' ? null : category;
  const activeResponse =
    response && response.data.category === expectedCategory ? response : null;
  const rawRows = activeResponse?.data.rows ?? [];

  const filteredRows = useMemo(
    () => applyScreenerFilters(rawRows, filters),
    [rawRows, filters],
  );

  const sortedRows = useMemo(
    () => sortScreenerRows(filteredRows, sortField, sortDirection),
    [filteredRows, sortField, sortDirection],
  );

  const tapeStats = useMemo(() => {
    if (filteredRows.length === 0) {
      return {
        totalMcap: null as number | null,
        totalVol: null as number | null,
        gainers: 0,
        losers: 0,
        medianChange: null as number | null,
      };
    }
    let totalMcap = 0;
    let totalVol = 0;
    let gainers = 0;
    let losers = 0;
    const changes: number[] = [];

    for (const r of filteredRows) {
      totalMcap += r.marketCapUsd;
      totalVol += r.volume24hUsd;
      if (r.change24hPct > 0) gainers += 1;
      else if (r.change24hPct < 0) losers += 1;
      changes.push(r.change24hPct);
    }

    changes.sort((a, b) => a - b);
    const mid = Math.floor(changes.length / 2);
    const medianChange =
      changes.length % 2 === 1
        ? (changes[mid] ?? null)
        : ((changes[mid - 1] ?? 0) + (changes[mid] ?? 0)) / 2;

    return { totalMcap, totalVol, gainers, losers, medianChange };
  }, [filteredRows]);

  const handleSort = useCallback(
    (field: SortField) => {
      setSortField((prev) => {
        if (prev === field) {
          setSortDirection((dir) => (dir === 'asc' ? 'desc' : 'asc'));
          return prev;
        }
        setSortDirection(field === 'rank' || field === 'symbol' ? 'asc' : 'desc');
        return field;
      });
    },
    [],
  );

  const hasActiveFilters =
    filters.query.trim() !== '' ||
    filters.direction !== 'all' ||
    filters.mcapTier !== 'all' ||
    filters.minVolume !== 'all';

  const resetFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
    setSelectedKey(null);
  }, []);

  return (
    <main className="desk-shell">
      <header className="desk-topbar">
        <div className="desk-brand">
          <div className="desk-badge mono" aria-hidden="true">
            SC
          </div>
          <div>
            <h1 className="desk-title">
              <span>Surf Screener Desk</span>
              <span className="pill pill-amber mono">Top {SCREENER_UNIVERSE_SIZE}</span>
              <span className="pill mono">127.0.0.1</span>
            </h1>
            <p className="desk-sub">
              Server-only @surf-ai/sdk ranking snapshot · Client-side multi-metric filter &amp; heatmap
            </p>
          </div>
        </div>

        <div className="desk-controls">
          <span className="panel-meta mono">
            {activeResponse
              ? `${activeResponse.cached ? 'Cached' : 'Fetched'} ${formatUtcTime(activeResponse.fetchedAt)}`
              : loading
                ? 'Loading snapshot…'
                : 'Snapshot unavailable'}
          </span>
          <button
            type="button"
            className="refresh-btn"
            onClick={() => void loadScreener(category, true)}
            disabled={loading || refreshing}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              className={refreshing ? 'spin' : undefined}
              aria-hidden="true"
            >
              <path
                d="M21 12a9 9 0 1 1-2.64-6.36"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M21 3v6h-6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
          </button>
        </div>
      </header>

      {error ? (
        <section
          className={`error-banner${error.code === 'RATE_LIMITED' || error.code === 'NO_DATA' ? ' warning' : ''}`}
          role="alert"
          aria-live="polite"
        >
          <div className="error-banner-body">
            <div className="error-banner-head">
              <span className="error-code-badge mono">
                {error.code} · {error.status}
              </span>
              <span className="error-title">{error.title}</span>
              {!error.retryable ? (
                <span className="pill mono">Action required · Auto-retry off</span>
              ) : null}
            </div>
            <p className="error-message">{error.message}</p>
            <p className="error-hint">{error.hint}</p>
          </div>
          {error.retryable ? (
            <button
              type="button"
              className="refresh-btn"
              onClick={() => void loadScreener(category, true)}
              disabled={refreshing}
            >
              {refreshing ? 'Retrying…' : 'Retry'}
            </button>
          ) : null}
        </section>
      ) : null}

      <section className="tape-strip" aria-label="Filtered market summary">
        <div className="tape-cell">
          <span className="tape-label">Filtered Assets</span>
          <span className="tape-value mono">
            {activeResponse ? `${filteredRows.length} / ${rawRows.length}` : '—'}
          </span>
          <span className="tape-sub mono">
            {category === 'ALL' ? 'All categories' : CATEGORY_LABELS[category]}
          </span>
        </div>

        <div className="tape-cell">
          <span className="tape-label">Aggregate Market Cap</span>
          <span className="tape-value mono">
            {activeResponse ? formatCompactUsd(tapeStats.totalMcap) : '—'}
          </span>
          <span className="tape-sub mono">Across shown rows</span>
        </div>

        <div className="tape-cell">
          <span className="tape-label">Aggregate 24h Volume</span>
          <span className="tape-value mono">
            {activeResponse ? formatCompactUsd(tapeStats.totalVol) : '—'}
          </span>
          <span className="tape-sub mono">Reported 24h turnover</span>
        </div>

        <div className="tape-cell">
          <span className="tape-label">24h Breadth / Median</span>
          <span className="tape-value mono">
            {activeResponse ? (
              <>
                <span className="delta-text up">{tapeStats.gainers}↑</span>{' '}
                <span style={{ color: 'var(--text-muted)' }}>/</span>{' '}
                <span className="delta-text down">{tapeStats.losers}↓</span>
              </>
            ) : (
              '—'
            )}
          </span>
          <span className="tape-sub mono">
            Median {activeResponse ? formatSignedPct(tapeStats.medianChange) : '—'}
          </span>
        </div>
      </section>

      <ScreenerHeatmap
        rows={filteredRows}
        loading={loading || (refreshing && !activeResponse)}
        selectedKey={selectedKey}
        onSelectRow={setSelectedKey}
      />

      <section className="filter-bar" aria-label="Screener filters">
        <div className="filter-row">
          <input
            type="search"
            className="search-input"
            aria-label="Filter by symbol or name"
            placeholder="Filter symbol or asset name (e.g. BTC, SOL, Uniswap)…"
            value={filters.query}
            onChange={(e) => setFilters((prev) => ({ ...prev, query: e.target.value }))}
          />

          <select
            className="select-control"
            aria-label="Sector category"
            value={category}
            onChange={(e) => setCategory(e.target.value as ScreenerCategory | 'ALL')}
          >
            <option value="ALL">All Categories (Top 100)</option>
            {SCREENER_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {CATEGORY_LABELS[cat]}
              </option>
            ))}
          </select>

          <div className="segmented" role="group" aria-label="24h price direction filter">
            {(
              [
                ['all', 'All'],
                ['gainers', 'Gainers'],
                ['losers', 'Losers'],
              ] as const satisfies ReadonlyArray<readonly [DirectionFilter, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={`segmented-btn${filters.direction === val ? ' active' : ''}`}
                aria-pressed={filters.direction === val}
                onClick={() => setFilters((prev) => ({ ...prev, direction: val }))}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            className="select-control"
            aria-label="Market cap tier"
            value={filters.mcapTier}
            onChange={(e) =>
              setFilters((prev) => ({ ...prev, mcapTier: e.target.value as MarketCapTier }))
            }
          >
            <option value="all">MCap: Any</option>
            <option value="mega">Mega (≥ $10B)</option>
            <option value="large">Large ($1B – $10B)</option>
            <option value="mid">Mid ($100M – $1B)</option>
            <option value="small">Small (&lt; $100M)</option>
          </select>

          <select
            className="select-control"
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

          {hasActiveFilters ? (
            <button type="button" className="reset-link" onClick={resetFilters}>
              Reset
            </button>
          ) : null}
        </div>
      </section>

      <ScreenerTable
        rows={sortedRows}
        totalCount={rawRows.length}
        loading={loading || (refreshing && !activeResponse)}
        sortField={sortField}
        sortDirection={sortDirection}
        selectedKey={selectedKey}
        hasActiveFilters={hasActiveFilters}
        onSort={handleSort}
        onSelectRow={setSelectedKey}
        onResetFilters={resetFilters}
      />

      <footer className="desk-footer mono">
        <div className="footer-group">
          <span>Source: {activeResponse?.source ?? 'Surf Market Ranking API'}</span>
          <span>Billing: {formatAuthBillingLabel(activeResponse?.authModeHint)}</span>
          {activeResponse && activeResponse.data.droppedInvalidRows > 0 ? (
            <span>{activeResponse.data.droppedInvalidRows} invalid row(s) skipped</span>
          ) : null}
        </div>
        <div className="footer-group">
          <span>
            Cache:{' '}
            {activeResponse
              ? `${Math.round(activeResponse.cacheTtlMs / 1000)}s TTL (${activeResponse.cached ? 'hit' : 'fetched'})`
              : '—'}
          </span>
        </div>
      </footer>
    </main>
  );
}
