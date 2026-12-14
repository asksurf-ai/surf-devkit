'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SUPPORTED_SYMBOLS,
  type AuthBillingHint,
  type MarketApiResponse,
  type MarketSymbol,
  type SafeMarketError,
  type TimeframeKey,
} from '@/lib/market-types';
import { formatLocalTimestamp, formatUtcTimestamp } from '@/lib/format';
import { AssetCard } from './asset-card';
import { ErrorBanner } from './error-banner';
import { KlineChart } from './kline-chart';
import { MarketChart } from './market-chart';

function formatAuthBillingLabel(hint: AuthBillingHint | undefined): string {
  if (hint === 'anonymous') {
    return 'Anonymous · daily free quota';
  }
  if (hint === 'api-key') {
    return 'API key · paid credit billing';
  }
  return 'Auto · CLI key if set, else daily free quota';
}

function createNetworkFailureError(): SafeMarketError {
  return {
    code: 'UPSTREAM_UNAVAILABLE',
    status: 503,
    title: 'Local market server unreachable',
    message: 'Could not reach GET /api/market on this loopback instance.',
    hint: 'Verify the local Next.js server is running on 127.0.0.1 and click Retry.',
    retryable: true,
    autoRetry: false,
  };
}

function isSafeMarketError(value: unknown): value is SafeMarketError {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.code === 'string' &&
    typeof candidate.status === 'number' &&
    typeof candidate.title === 'string' &&
    typeof candidate.message === 'string' &&
    typeof candidate.hint === 'string'
  );
}

export function MarketDashboard() {
  const [data, setData] = useState<MarketApiResponse | null>(null);
  const [topError, setTopError] = useState<SafeMarketError | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [selectedSymbol, setSelectedSymbol] = useState<MarketSymbol>('BTC');
  const [timeframe, setTimeframe] = useState<TimeframeKey>('30D');
  const [klineRefreshSignal, setKlineRefreshSignal] = useState<number>(0);
  const abortRef = useRef<AbortController | null>(null);

  const loadMarket = useCallback(async (forceRefresh: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const url = forceRefresh ? '/api/market?refresh=1' : '/api/market';
      const response = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'X-Surf-Request': 'market-ui',
        },
        signal: controller.signal,
      });

      const payload = (await response.json().catch(() => null)) as
        | Partial<MarketApiResponse>
        | { error?: unknown }
        | null;

      if (controller.signal.aborted) {
        return;
      }

      if (payload && 'assets' in payload && payload.assets) {
        const typed = payload as MarketApiResponse;
        setData(typed);
        setTopError(typed.error ?? null);
      } else if (payload && 'error' in payload && isSafeMarketError(payload.error)) {
        setTopError(payload.error);
      } else if (!response.ok) {
        setTopError({
          code: response.status === 401 ? 'UNAUTHORIZED' : response.status === 402 ? 'QUOTA_EXCEEDED' : 'UPSTREAM_UNAVAILABLE',
          status: response.status,
          title: `Request failed (HTTP ${response.status})`,
          message: 'The market endpoint returned an unexpected error.',
          hint: 'Retry manually once the issue is resolved.',
          retryable: response.status !== 401 && response.status !== 402,
          autoRetry: false,
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setTopError(createNetworkFailureError());
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadMarket(false);
    return () => {
      abortRef.current?.abort();
    };
  }, [loadMarket]);

  const activeSnapshot = data?.assets[selectedSymbol] ?? null;

  const healthyCount = data
    ? SUPPORTED_SYMBOLS.filter((sym) => data.assets[sym].status === 'ok').length
    : 0;

  const statusTone =
    loading && !data
      ? ''
      : healthyCount === SUPPORTED_SYMBOLS.length && !topError
        ? 'live'
        : healthyCount > 0
          ? 'degraded'
          : 'error';

  const statusLabel =
    loading && !data
      ? 'Loading snapshot'
      : healthyCount === SUPPORTED_SYMBOLS.length && !topError
        ? data?.cached
          ? 'Snapshot · From cache'
          : 'Snapshot · Newly fetched'
        : healthyCount > 0
          ? 'Partial snapshot'
          : 'Unavailable';

  return (
    <main className="terminal-shell">
      <header className="topbar">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path
                d="M3 16.5L8.5 11L13 14.5L21 6.5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M16 6.5H21V11.5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <div>
            <h1 className="brand-title">
              <span>Surf Market Terminal</span>
              <span className="pill pill-loopback mono">127.0.0.1</span>
            </h1>
            <p className="brand-sub">
              BTC &amp; ETH spot history via server-only @surf-ai/sdk · No synthetic quotes
            </p>
          </div>
        </div>

        <div className="topbar-controls">
          <div className="status-meta mono">
            <span className="status-line">
              <span className={`status-dot ${statusTone}`} aria-hidden="true" />
              <span>{statusLabel}</span>
            </span>
            <span>
              {data
                ? `Cached ${formatLocalTimestamp(data.fetchedAt)} · ${selectedSymbol} quote ${formatUtcTimestamp(activeSnapshot?.latestTime ?? null)}`
                : 'On-demand snapshot'}
            </span>
          </div>

          <button
            type="button"
            className="refresh-btn"
            onClick={() => {
              void loadMarket(true);
              setKlineRefreshSignal((n) => n + 1);
            }}
            disabled={loading || refreshing}
          >
            <svg
              width="14"
              height="14"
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

      {topError ? (
        <ErrorBanner
          error={topError}
          refreshing={refreshing}
          onRetry={() => void loadMarket(true)}
        />
      ) : null}

      <section className="asset-grid" aria-label="Tracked assets">
        {SUPPORTED_SYMBOLS.map((sym) => (
          <AssetCard
            key={sym}
            symbol={sym}
            snapshot={data?.assets[sym] ?? null}
            loading={loading}
            selected={selectedSymbol === sym}
            onSelect={setSelectedSymbol}
          />
        ))}
      </section>

      <KlineChart
        symbol={selectedSymbol}
        refreshSignal={klineRefreshSignal}
        onSelectSymbol={setSelectedSymbol}
      />

      <MarketChart
        symbol={selectedSymbol}
        snapshot={activeSnapshot}
        timeframe={timeframe}
        loading={loading}
        onSelectSymbol={setSelectedSymbol}
        onSelectTimeframe={setTimeframe}
        onRetry={() => void loadMarket(true)}
      />

      <footer className="terminal-footer mono">
        <div className="footer-group">
          <span>Source: {data?.source ?? 'Surf Public Market API'}</span>
          <span>Billing: {formatAuthBillingLabel(data?.authModeHint)}</span>
          <span>Window: 30D UTC</span>
          <span>
            Cache:{' '}
            {data
              ? `${Math.round(data.cacheTtlMs / 1000)}s server TTL (${data.cached ? 'hit' : 'fetched'})`
              : '60s server TTL'}
          </span>
        </div>
        <div className="footer-group">
          <span>
            Cached UTC: {data ? formatUtcTimestamp(data.fetchedAt) : '—'}
          </span>
          <span>
            {selectedSymbol} quote UTC: {formatUtcTimestamp(activeSnapshot?.latestTime ?? null)}
          </span>
        </div>
      </footer>
    </main>
  );
}
