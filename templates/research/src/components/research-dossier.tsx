'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  SURF_REQUEST_HEADER,
  type ApiSuccess,
  type SafeApiError,
} from '@/lib/api-types';
import {
  RESEARCH_API_PATH,
  RESEARCH_QUERY_PATTERN,
  RESEARCH_REQUEST_TAG,
  type ResearchApiResponse,
  type ResearchData,
} from '@/lib/research-types';
import {
  createResearchHttpError,
  createResearchNetworkError,
  formatAuthBillingLabel,
  formatPriceUsd,
  formatSignedPct,
  formatUtcDateTime,
  isSafeApiError,
  projectMonogram,
} from '@/lib/research-ui';
import { ResearchBriefPanel } from './research-brief';
import { ResearchFundamentalsPanel } from './research-fundamentals';

const QUICK_LOOKUPS = ['Bitcoin', 'Ethereum', 'Solana', 'Uniswap', 'Aave'] as const;

export function ResearchDossier() {
  const [queryInput, setQueryInput] = useState('');
  const [activeQuery, setActiveQuery] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [response, setResponse] = useState<ApiSuccess<ResearchData> | null>(null);
  const [error, setError] = useState<SafeApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const loadResearch = useCallback(async (q: string, forceRefresh: boolean) => {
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
      const params = new URLSearchParams({ q });
      if (forceRefresh) {
        params.set('refresh', '1');
      }

      const res = await fetch(`${RESEARCH_API_PATH}?${params.toString()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          [SURF_REQUEST_HEADER]: RESEARCH_REQUEST_TAG,
        },
        signal: controller.signal,
      });

      const payload = (await res.json().catch(() => null)) as ResearchApiResponse | null;
      if (controller.signal.aborted || reqId !== reqIdRef.current) return;

      if (payload && payload.ok === true && payload.data) {
        setResponse(payload);
        setActiveQuery(payload.data.query);
      } else if (payload && payload.ok === false && isSafeApiError(payload.error)) {
        setError(payload.error);
      } else {
        setError(createResearchHttpError(res.status));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (reqId !== reqIdRef.current) return;
      setError(createResearchNetworkError());
    } finally {
      if (!controller.signal.aborted && reqId === reqIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const runSearch = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setValidationError('Enter a project name or ticker symbol (e.g. Ethereum, SOL, Aave).');
      return;
    }
    if (!RESEARCH_QUERY_PATTERN.test(trimmed)) {
      setValidationError(
        'Query must be 1–48 characters, starting with a letter or digit and using only letters, digits, spaces, ".", "_", or "-".',
      );
      return;
    }
    setValidationError(null);
    setQueryInput(trimmed);
    if (trimmed.toLowerCase() !== (activeQuery ?? '').toLowerCase()) {
      setResponse(null);
    }
    setActiveQuery(trimmed);
    void loadResearch(trimmed, false);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    runSearch(queryInput);
  };

  const handleRefresh = () => {
    if (!activeQuery) return;
    void loadResearch(activeQuery, true);
  };

  const activeResponse =
    response &&
    activeQuery !== null &&
    response.data.query.toLowerCase() === activeQuery.toLowerCase()
      ? response
      : null;
  const data = activeResponse?.data ?? null;
  const project = data?.project ?? null;

  const change24h = project?.token?.change24hPct ?? null;
  const changeTone =
    change24h === null ? '' : change24h > 0 ? ' up' : change24h < 0 ? ' down' : '';

  return (
    <main className="dossier-shell">
      <header className="masthead">
        <div>
          <div className="masthead-kicker mono">Surf Research · Equity &amp; Protocol Dossier</div>
          <h1 className="masthead-title">Project Fundamentals &amp; Sourced Briefs</h1>
          <p className="masthead-sub">
            Structured protocol metadata and Surf-indexed AI briefs via server-only{' '}
            <code className="mono">@surf-ai/sdk</code>
          </p>
        </div>

        <div className="masthead-meta">
          <span className="pill mono">127.0.0.1</span>
          {activeQuery ? (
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
        </div>
      </header>

      <section className="search-bar-card" aria-label="Project research search">
        <label htmlFor="research-query-input" className="search-label mono">
          Lookup Project by Name or Symbol
        </label>
        <form className="search-form" onSubmit={handleSubmit} noValidate>
          <input
            id="research-query-input"
            type="search"
            className="search-input"
            placeholder="Search a protocol or token (e.g. Ethereum, Uniswap, SOL)…"
            value={queryInput}
            onChange={(e) => {
              setQueryInput(e.target.value);
              if (validationError) setValidationError(null);
            }}
            aria-invalid={validationError !== null}
          />
          <button type="submit" className="search-submit" disabled={loading}>
            {loading ? 'Searching…' : 'Open Dossier'}
          </button>
        </form>

        {validationError ? (
          <p
            role="alert"
            style={{ margin: 0, fontSize: 12.5, fontWeight: 550, color: 'var(--down)' }}
          >
            {validationError}
          </p>
        ) : (
          <div className="quick-queries">
            <span>Quick lookup:</span>
            {QUICK_LOOKUPS.map((name) => (
              <button
                key={name}
                type="button"
                className="query-chip"
                onClick={() => runSearch(name)}
                disabled={loading}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </section>

      {error ? (
        <section
          className={`error-banner${error.code === 'RATE_LIMITED' || error.code === 'NO_DATA' || error.code === 'NOT_FOUND' ? ' warning' : ''}`}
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
          {activeQuery && error.retryable ? (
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
        <div className="dossier-grid" aria-label="Loading research dossier">
          <div className="editorial-sheet">
            <div className="skeleton" style={{ width: '48%', height: 24 }} />
            <div className="skeleton" style={{ width: '92%', height: 18 }} />
            <div className="skeleton" style={{ width: '100%', height: 140 }} />
          </div>
          <div className="fundamentals-sheet">
            <div className="skeleton" style={{ width: '60%', height: 22 }} />
            <div className="skeleton" style={{ width: '100%', height: 210 }} />
          </div>
        </div>
      ) : !data || !project ? (
        <section className="empty-dossier" aria-label="Search prompt">
          {activeQuery && error ? (
            <>
              <h2 className="empty-dossier-title">
                No dossier loaded for &ldquo;{activeQuery}&rdquo;
              </h2>
              <p className="empty-dossier-desc">
                {error.hint} Previous project data has been cleared to avoid mismatched reports.
              </p>
            </>
          ) : (
            <>
              <h2 className="empty-dossier-title">Select or search a project to compile its dossier</h2>
              <p className="empty-dossier-desc">
                Every dossier combines live fundamentals from <code className="mono">/v1/project/detail</code>{' '}
                with sourced Surf AI briefs from <code className="mono">/v1/project/ai-news</code>.
                Nothing is fabricated or pre-filled locally.
              </p>
            </>
          )}
        </section>
      ) : (
        <>
          <section className="subject-header" aria-label={`${project.name} overview`}>
            <div className="subject-identity">
              <div className="subject-monogram" aria-hidden="true">
                {projectMonogram(project.name, project.symbol)}
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="subject-name-row">
                  <h2 className="subject-name">{project.name}</h2>
                  {project.symbol ? (
                    <span className="subject-symbol mono">{project.symbol}</span>
                  ) : null}
                  {project.slug ? (
                    <span className="pill mono">{project.slug}</span>
                  ) : null}
                </div>

                {project.description ? (
                  <p className="subject-desc">{project.description}</p>
                ) : null}

                {project.tags.length > 0 ? (
                  <div className="tag-row">
                    {project.tags.slice(0, 8).map((tag) => (
                      <span key={tag} className="tag-badge">
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            {project.token ? (
              <div className="subject-quote">
                <span className="subject-price mono">
                  {formatPriceUsd(project.token.priceUsd)}
                </span>
                <span className={`delta-inline mono${changeTone}`}>
                  {change24h !== null ? `${formatSignedPct(change24h)} (24h)` : '24h Δ —'}
                </span>
              </div>
            ) : null}
          </section>

          <div className="dossier-grid">
            <ResearchBriefPanel
              key={project.id}
              projectId={project.id}
              reportSection={data.report}
              onRetry={handleRefresh}
            />
            <ResearchFundamentalsPanel project={project} />
          </div>
        </>
      )}

      <footer className="dossier-footer mono">
        <div className="footer-group">
          <span>Source: {activeResponse?.source ?? 'Surf Project Detail & AI News APIs'}</span>
          <span>Billing: {formatAuthBillingLabel(activeResponse?.authModeHint)}</span>
        </div>
        <div className="footer-group">
          <span>
            {activeResponse
              ? `Fetched ${formatUtcDateTime(activeResponse.fetchedAt)} · ${Math.round(activeResponse.cacheTtlMs / 1000)}s TTL (${activeResponse.cached ? 'hit' : 'fetched'})`
              : 'On-demand lookup'}
          </span>
        </div>
      </footer>
    </main>
  );
}
