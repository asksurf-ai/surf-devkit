'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SURF_REQUEST_HEADER,
  type ApiSuccess,
  type SafeApiError,
} from '@/lib/api-types';
import {
  SOCIAL_API_PATH,
  SOCIAL_RANGES,
  SOCIAL_REQUEST_TAG,
  type SocialApiResponse,
  type SocialData,
  type SocialRange,
} from '@/lib/social-types';
import {
  createSocialHttpError,
  createSocialNetworkError,
  formatAuthBillingLabel,
  formatUtcTime,
  isSafeApiError,
} from '@/lib/social-ui';
import { SocialKolPanel } from './social-kols';
import { SocialSentimentPanel } from './social-sentiment';
import { SocialTrendingPanel } from './social-trending';

export function SocialRadar() {
  const [range, setRange] = useState<SocialRange>('24h');
  const [response, setResponse] = useState<ApiSuccess<SocialData> | null>(null);
  const [error, setError] = useState<SafeApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef(0);

  const loadSocial = useCallback(async (targetRange: SocialRange, forceRefresh: boolean) => {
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
      const params = new URLSearchParams({ range: targetRange });
      if (forceRefresh) {
        params.set('refresh', '1');
      }

      const res = await fetch(`${SOCIAL_API_PATH}?${params.toString()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          [SURF_REQUEST_HEADER]: SOCIAL_REQUEST_TAG,
        },
        signal: controller.signal,
      });

      const payload = (await res.json().catch(() => null)) as SocialApiResponse | null;
      if (controller.signal.aborted || reqId !== reqIdRef.current) return;

      if (payload && payload.ok === true && payload.data) {
        setResponse(payload);
        setError(null);
      } else if (payload && payload.ok === false && isSafeApiError(payload.error)) {
        setError(payload.error);
      } else {
        setError(createSocialHttpError(res.status));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (reqId !== reqIdRef.current) return;
      setError(createSocialNetworkError());
    } finally {
      if (!controller.signal.aborted && reqId === reqIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    setResponse(null);
    void loadSocial(range, false);
    return () => abortRef.current?.abort();
  }, [range, loadSocial]);

  const activeResponse =
    response && response.data.range === range ? response : null;
  const data = activeResponse?.data ?? null;
  const isInitialOrSwitching = loading || (refreshing && !activeResponse);
  const handleRetry = useCallback(() => {
    void loadSocial(range, true);
  }, [loadSocial, range]);

  return (
    <main className="radar-shell">
      <header className="radar-topbar">
        <div className="radar-brand">
          <div className="radar-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
              <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.8" />
              <path d="M12 12L18 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </div>
          <div>
            <h1 className="radar-title">
              <span>Surf Social Radar</span>
              <span className="pill pill-teal mono">Signals</span>
              <span className="pill mono">127.0.0.1</span>
            </h1>
            <p className="radar-sub">
              Trending project heat, smart-money KOL rankings &amp; BTC Fear/Greed via @surf-ai/sdk
            </p>
          </div>
        </div>

        <div className="radar-controls">
          <div className="segmented" role="group" aria-label="Select trending heat window">
            {SOCIAL_RANGES.map((r) => (
              <button
                key={r}
                type="button"
                className={`segmented-btn${range === r ? ' active' : ''}`}
                aria-pressed={range === r}
                onClick={() => setRange(r)}
              >
                {r.toUpperCase()}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="refresh-btn"
            onClick={handleRetry}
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
              onClick={handleRetry}
              disabled={refreshing}
            >
              {refreshing ? 'Retrying…' : 'Retry'}
            </button>
          ) : null}
        </section>
      ) : null}

      <SocialSentimentPanel
        section={data?.sentiment ?? null}
        loading={isInitialOrSwitching}
        onRetry={handleRetry}
      />

      <div className="intelligence-grid">
        <SocialTrendingPanel
          section={data?.trending ?? null}
          range={range}
          loading={isInitialOrSwitching}
          onRetry={handleRetry}
        />
        <SocialKolPanel
          section={data?.kols ?? null}
          loading={isInitialOrSwitching}
          onRetry={handleRetry}
        />
      </div>

      <footer className="radar-footer mono">
        <div className="footer-group">
          <span>Source: {activeResponse?.source ?? 'Surf Heatscore, KOL & Fear-Greed APIs'}</span>
          <span>Billing: {formatAuthBillingLabel(activeResponse?.authModeHint)}</span>
        </div>
        <div className="footer-group">
          <span>
            {activeResponse
              ? `Fetched ${formatUtcTime(activeResponse.fetchedAt)} · ${Math.round(activeResponse.cacheTtlMs / 1000)}s TTL (${activeResponse.cached ? 'hit' : 'fetched'})`
              : isInitialOrSwitching
                ? 'Loading snapshot…'
                : 'Snapshot unavailable'}
          </span>
        </div>
      </footer>
    </main>
  );
}
