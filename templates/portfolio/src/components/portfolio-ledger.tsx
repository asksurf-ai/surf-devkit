'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  SURF_REQUEST_HEADER,
  type ApiSuccess,
  type SafeApiError,
} from '@/lib/api-types';
import {
  EVM_ADDRESS_PATTERN,
  PORTFOLIO_API_PATH,
  PORTFOLIO_REQUEST_TAG,
  type PortfolioApiResponse,
  type PortfolioData,
} from '@/lib/portfolio-types';
import {
  createPortfolioHttpError,
  createPortfolioNetworkError,
  formatAuthBillingLabel,
  formatUtcTimestamp,
  isSafeApiError,
  shortenAddress,
} from '@/lib/portfolio-ui';
import { PortfolioAllocationCard } from './portfolio-allocation';
import { PortfolioHoldingsTable } from './portfolio-holdings';
import { PortfolioNetWorthCard } from './portfolio-net-worth';

export function PortfolioLedger() {
  const [addressInput, setAddressInput] = useState('');
  const [activeAddress, setActiveAddress] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [response, setResponse] = useState<ApiSuccess<PortfolioData> | null>(null);
  const [error, setError] = useState<SafeApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedFilter, setSelectedFilter] = useState<{
    mode: 'token' | 'chain';
    value: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const loadPortfolio = useCallback(async (address: string, forceRefresh: boolean) => {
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
      const params = new URLSearchParams({ address });
      if (forceRefresh) {
        params.set('refresh', '1');
      }

      const res = await fetch(`${PORTFOLIO_API_PATH}?${params.toString()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          [SURF_REQUEST_HEADER]: PORTFOLIO_REQUEST_TAG,
        },
        signal: controller.signal,
      });

      const payload = (await res.json().catch(() => null)) as PortfolioApiResponse | null;
      if (controller.signal.aborted || reqId !== reqIdRef.current) return;

      if (payload && payload.ok === true && payload.data) {
        setResponse(payload);
        setActiveAddress(payload.data.address);
        setSelectedFilter(null);
      } else if (payload && payload.ok === false && isSafeApiError(payload.error)) {
        setError(payload.error);
      } else {
        setError(createPortfolioHttpError(res.status));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (reqId !== reqIdRef.current) return;
      setError(createPortfolioNetworkError());
    } finally {
      if (!controller.signal.aborted && reqId === reqIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = addressInput.trim();
    if (!trimmed) {
      setValidationError('Enter an EVM wallet address starting with 0x followed by 40 hex characters.');
      return;
    }
    if (!EVM_ADDRESS_PATTERN.test(trimmed)) {
      setValidationError(
        'Invalid EVM address format. Expected 0x + 40 hexadecimal characters (Solana addresses and ENS names are not supported).',
      );
      return;
    }
    const normalized = trimmed.toLowerCase();
    setValidationError(null);
    if (normalized !== activeAddress) {
      setResponse(null);
      setSelectedFilter(null);
    }
    setActiveAddress(normalized);
    void loadPortfolio(normalized, false);
  };

  const handleRefresh = () => {
    if (!activeAddress) return;
    void loadPortfolio(activeAddress, true);
  };

  const activeResponse =
    response &&
    activeAddress !== null &&
    response.data.address.toLowerCase() === activeAddress
      ? response
      : null;
  const data = activeResponse?.data ?? null;

  return (
    <main className="ledger-shell">
      <header className="ledger-header">
        <div className="ledger-brand">
          <div className="ledger-mark" aria-hidden="true">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none">
              <rect x="3" y="5" width="18" height="14" rx="2" stroke="currentColor" strokeWidth="2" />
              <path d="M16 12h5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </div>
          <div>
            <h1 className="ledger-title">
              <span>Surf Portfolio Ledger</span>
              <span className="pill pill-navy mono">EVM</span>
              <span className="pill mono">127.0.0.1</span>
            </h1>
            <p className="ledger-sub">
              On-chain wallet holdings, token/chain allocation &amp; 24h net-worth change via @surf-ai/sdk
            </p>
          </div>
        </div>

        {activeAddress ? (
          <button
            type="button"
            className="refresh-btn"
            onClick={handleRefresh}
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
        ) : null}
      </header>

      <section className="lookup-card" aria-label="Wallet address lookup">
        <label htmlFor="wallet-address-input" className="lookup-label">
          EVM Wallet Address
        </label>
        <form className="lookup-form" onSubmit={handleSubmit} noValidate>
          <input
            id="wallet-address-input"
            type="text"
            className="lookup-input"
            placeholder="Paste an EVM address (0x followed by 40 hex characters)…"
            autoComplete="off"
            spellCheck={false}
            value={addressInput}
            onChange={(e) => {
              setAddressInput(e.target.value);
              if (validationError) setValidationError(null);
            }}
            aria-invalid={validationError !== null}
            aria-describedby="wallet-address-help"
          />
          <button type="submit" className="primary-btn" disabled={loading}>
            {loading ? 'Loading…' : 'Inspect Wallet'}
          </button>
        </form>
        {validationError ? (
          <p className="lookup-validation" role="alert">
            {validationError}
          </p>
        ) : (
          <p id="wallet-address-help" className="lookup-hint">
            Read-only lookup across EVM chains via GET {PORTFOLIO_API_PATH}. No private keys or
            wallet connections required.
          </p>
        )}
      </section>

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
          {activeAddress && error.retryable ? (
            <button
              type="button"
              className="refresh-btn"
              onClick={handleRefresh}
              disabled={refreshing}
            >
              {refreshing ? 'Retrying…' : 'Retry'}
            </button>
          ) : null}
        </section>
      ) : null}

      {(loading || refreshing) && !data ? (
        <section className="overview-grid" aria-label="Loading portfolio snapshot" aria-busy="true">
          <p className="lookup-hint loading-note" role="status">
            Loading holdings… wallets with many tokens can take a minute or more.
          </p>
          <div className="ledger-card">
            <div className="skeleton" style={{ width: '42%', height: 18 }} />
            <div className="skeleton" style={{ width: '58%', height: 42 }} />
            <div className="skeleton" style={{ width: '100%', height: 220 }} />
          </div>
          <div className="ledger-card">
            <div className="skeleton" style={{ width: '55%', height: 18 }} />
            <div className="skeleton" style={{ width: 170, height: 170, borderRadius: '50%', alignSelf: 'center' }} />
            <div className="skeleton" style={{ width: '100%', height: 96 }} />
          </div>
        </section>
      ) : !data ? (
        <section className="empty-ledger" aria-label="Empty wallet state">
          {activeAddress && error ? (
            <>
              <h2 className="empty-ledger-title">
                Unable to load wallet {shortenAddress(activeAddress)}
              </h2>
              <p className="empty-ledger-desc">
                {error.hint} Previous wallet data has been cleared to avoid mismatched balances.
              </p>
            </>
          ) : (
            <>
              <h2 className="empty-ledger-title">Enter an EVM address to inspect holdings</h2>
              <p className="empty-ledger-desc">
                No default wallet is preloaded. Paste any 42-character <code className="mono">0x</code>{' '}
                address above to fetch live multi-chain balances, asset distribution, and 24-hour
                net-worth history from <code className="mono">@surf-ai/sdk</code>.
              </p>
            </>
          )}
        </section>
      ) : (
        <>
          <div className="overview-grid">
            <PortfolioNetWorthCard
              address={data.address}
              holdingsSection={data.holdings}
              netWorthSection={data.netWorth}
              onRetry={handleRefresh}
            />
            <PortfolioAllocationCard
              holdingsSection={data.holdings}
              selectedFilter={selectedFilter}
              onSelectFilter={setSelectedFilter}
              onRetry={handleRefresh}
            />
          </div>

          <PortfolioHoldingsTable
            holdingsSection={data.holdings}
            selectedFilter={selectedFilter}
            onClearFilter={() => setSelectedFilter(null)}
            onRetry={handleRefresh}
          />
        </>
      )}

      <footer className="ledger-footer mono">
        <div className="footer-group">
          <span>Source: {activeResponse?.source ?? 'Surf Wallet Detail & Net Worth APIs'}</span>
          <span>Billing: {formatAuthBillingLabel(activeResponse?.authModeHint)}</span>
        </div>
        <div className="footer-group">
          <span>
            {activeResponse
              ? `Fetched ${formatUtcTimestamp(activeResponse.fetchedAt)} · ${Math.round(activeResponse.cacheTtlMs / 1000)}s TTL (${activeResponse.cached ? 'hit' : 'fetched'})`
              : 'On-demand lookup'}
          </span>
        </div>
      </footer>
    </main>
  );
}
