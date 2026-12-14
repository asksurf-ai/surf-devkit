'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AppShell, MetaFooter, type Freshness } from '@/components/shell/app-shell';
import { Cell, Cells, Panel } from '@/components/ui/panel';
import { Skeleton, StaleBanner, StatePanel } from '@/components/ui/state-panel';
import { SURF_REQUEST_HEADER, type ApiSuccess, type SafeApiError } from '@/lib/api-types';
import {
  ALL_ROWS,
  EVM_ADDRESS_PATTERN,
  PORTFOLIO_API_PATH,
  PORTFOLIO_REQUEST_TAG,
  type PortfolioApiResponse,
  type PortfolioData,
} from '@/lib/portfolio-types';
import { createPortfolioHttpError, createPortfolioNetworkError, isSafeApiError, shortenAddress } from '@/lib/portfolio-ui';
import { PortfolioAllocation } from './portfolio-allocation';
import { PortfolioHoldings } from './portfolio-holdings';
import { PortfolioOverview } from './portfolio-overview';

/** first: a new address; refresh: R / Refresh; all: "Show all" (served from the route's cache). */
type LoadMode = 'first' | 'refresh' | 'all';

export function PortfolioView() {
  const [addressInput, setAddressInput] = useState('');
  const [activeAddress, setActiveAddress] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [response, setResponse] = useState<ApiSuccess<PortfolioData> | null>(null);
  const [error, setError] = useState<SafeApiError | null>(null);
  const [allError, setAllError] = useState<SafeApiError | null>(null);
  const [busy, setBusy] = useState<LoadMode | null>(null);
  const [showAll, setShowAll] = useState(false);
  /** The response on screen carries every row (it came from rows=all). */
  const [hasAllRows, setHasAllRows] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const load = useCallback(async (address: string, mode: LoadMode, allRows: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++reqIdRef.current;
    setBusy(mode);
    if (mode === 'all') setAllError(null);
    else setError(null);

    const fail = (err: SafeApiError) => (mode === 'all' ? setAllError(err) : setError(err));
    try {
      const params = new URLSearchParams({ address });
      if (allRows) params.set('rows', ALL_ROWS);
      if (mode === 'refresh') params.set('refresh', '1');
      const res = await fetch(`${PORTFOLIO_API_PATH}?${params.toString()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json', [SURF_REQUEST_HEADER]: PORTFOLIO_REQUEST_TAG },
        signal: controller.signal,
      });
      const payload = (await res.json().catch(() => null)) as PortfolioApiResponse | null;
      if (controller.signal.aborted || reqId !== reqIdRef.current) return;

      if (payload && payload.ok === true && payload.data) {
        setResponse(payload);
        setHasAllRows(allRows);
        setError(null);
        // Any good answer replaces the rows a failed "Show all" was about.
        setAllError(null);
        if (mode === 'all') setShowAll(true);
      } else if (payload && payload.ok === false && isSafeApiError(payload.error)) {
        fail(payload.error);
      } else {
        fail(createPortfolioHttpError(res.status));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (reqId !== reqIdRef.current) return;
      fail(createPortfolioNetworkError());
    } finally {
      if (!controller.signal.aborted && reqId === reqIdRef.current) setBusy(null);
    }
  }, []);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = addressInput.trim();
    if (!EVM_ADDRESS_PATTERN.test(trimmed)) {
      setValidationError(
        trimmed
          ? 'That is not an EVM address: expected 0x and 40 hex digits. ENS names and Solana addresses are not supported.'
          : 'Paste an EVM address: 0x and 40 hex digits.',
      );
      return;
    }
    const normalized = trimmed.toLowerCase();
    setValidationError(null);
    if (normalized !== activeAddress) {
      // Never show one wallet's numbers under another address.
      setResponse(null);
      setShowAll(false);
      setHasAllRows(false);
      setAllError(null);
    }
    setActiveAddress(normalized);
    void load(normalized, 'first', normalized === activeAddress && showAll);
  };

  const refresh = useCallback(() => {
    if (activeAddress) void load(activeAddress, 'refresh', showAll);
  }, [activeAddress, load, showAll]);

  const toggleShowAll = useCallback(() => {
    if (!activeAddress) return;
    if (showAll || hasAllRows) setShowAll(!showAll);
    else void load(activeAddress, 'all', true);
  }, [activeAddress, hasAllRows, load, showAll]);

  const pasteAddress = useCallback(async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) setAddressInput(text);
    } catch {
      // Clipboard access refused: let the user paste by hand.
    }
    inputRef.current?.focus();
  }, []);

  const shown = response && response.data.address === activeAddress ? response : null;
  const data = shown?.data ?? null;
  // A first lookup, or Try again after it failed: nothing to show yet.
  const loadingWithoutData = (busy === 'first' || busy === 'refresh') && !data;

  const freshness: Freshness = loadingWithoutData
    ? { status: 'loading' }
    : shown && error
      ? { status: 'stale', fetchedAt: shown.fetchedAt }
      : shown
        ? { status: 'live', fetchedAt: shown.fetchedAt, cacheTtlMs: shown.cacheTtlMs }
        : activeAddress
          ? { status: 'unavailable' }
          : { status: 'idle', label: 'Enter a wallet' };

  // Wallet data has no anonymous quota: every lookup is billed to the API key.
  const footer = (
    <MetaFooter
      source={shown?.source}
      authModeHint={shown?.authModeHint}
      fetchedAt={shown?.fetchedAt}
      cached={shown?.cached}
      billing="Billed to your API key · no free quota"
    >
      {data ? <span className="ui-mono">{shortenAddress(data.address)} · EVM</span> : null}
    </MetaFooter>
  );

  const holdings = data?.holdings.status === 'ok' ? data.holdings.value : null;
  const holdingsError = data?.holdings.status === 'error' ? data.holdings.error : null;

  return (
    <AppShell
      appName="Portfolio"
      crumb={activeAddress ? <span className="ui-mono">{shortenAddress(activeAddress)}</span> : undefined}
      freshness={freshness}
      onRefresh={activeAddress ? refresh : undefined}
      refreshing={busy === 'refresh'}
      refreshDisabled={busy === 'first' || busy === 'all'}
    >
      {shown && error ? <StaleBanner shownAt={shown.fetchedAt} error={error} onRetry={refresh} retrying={busy === 'refresh'} /> : null}

      <Panel label="Wallet">
        <form className="pf-address" onSubmit={handleSubmit} noValidate>
          <label className="ui-field pf-address-field">
            <span className="ui-label">Wallet</span>
            <input
              ref={inputRef}
              className="ui-mono"
              type="text"
              placeholder="0x… EVM address"
              autoComplete="off"
              spellCheck={false}
              value={addressInput}
              onChange={(e) => {
                setAddressInput(e.target.value);
                if (validationError) setValidationError(null);
              }}
              aria-invalid={validationError !== null}
              aria-describedby={validationError ? 'pf-address-error' : undefined}
            />
          </label>
          <button type="submit" className="ui-button" data-variant="primary" disabled={busy === 'first'}>
            {busy === 'first' ? 'Loading…' : 'Inspect'}
            <kbd className="ui-kbd" aria-hidden="true">
              ↵
            </kbd>
          </button>
        </form>
        {validationError ? (
          <p id="pf-address-error" className="pf-address-error" role="alert">
            {validationError}
          </p>
        ) : null}

        <div className="pf-body">
          {data ? (
            <>
              {/* Keyed by fetch, so an inspected sample never outlives the data it came from. */}
              <PortfolioOverview key={`${data.address}:${shown?.fetchedAt}`} data={data} onRetry={refresh} retrying={busy === 'refresh'} />
              {holdings ? <PortfolioAllocation holdings={holdings} onRetry={refresh} retrying={busy === 'refresh'} /> : null}
            </>
          ) : loadingWithoutData ? (
            <StatePanel kind="loading" label="Loading the wallet">
              <Cells columns="340px minmax(0, 1fr)" mobileColumns="minmax(0, 1fr)">
                <Cell>
                  <Skeleton width="30%" height={10} />
                  <Skeleton width="70%" height={34} style={{ marginTop: 10 }} />
                  <Skeleton width="45%" height={10} style={{ marginTop: 10 }} />
                </Cell>
                <Cell>
                  <Skeleton height={180} />
                </Cell>
              </Cells>
              <p className="ui-label pf-wait">Wallets with thousands of tokens take up to a minute and a half to load.</p>
            </StatePanel>
          ) : error?.code === 'UNAUTHORIZED' ? (
            <StatePanel kind="needs-key" title="Wallet data needs an API key" error={error} />
          ) : error && activeAddress ? (
            <StatePanel kind="error" title={`Wallet ${shortenAddress(activeAddress)} didn’t load`} error={error} onRetry={refresh} retrying={busy === 'refresh'} />
          ) : (
            <StatePanel
              kind="empty"
              title="Look up a wallet"
              message="Paste an EVM address to see what it holds, where the value sits and how it moved over the last 24 hours. Wallet data needs an API key; each lookup is billed to it."
              actions={
                <button type="button" className="ui-button" onClick={() => void pasteAddress()}>
                  Paste from clipboard
                </button>
              }
            />
          )}
        </div>
        {data ? null : footer}
      </Panel>

      {data ? (
        <Panel label="Holdings">
          {holdingsError ? (
            <StatePanel kind="error" title="Holdings didn’t load" error={holdingsError} onRetry={refresh} retrying={busy === 'refresh'} />
          ) : holdings ? (
            <PortfolioHoldings
              key={data.address}
              holdings={holdings}
              showAll={showAll}
              onToggleShowAll={toggleShowAll}
              loadingAll={busy === 'all'}
              allError={allError}
              onRetry={refresh}
            />
          ) : null}
          {footer}
        </Panel>
      ) : null}
    </AppShell>
  );
}
