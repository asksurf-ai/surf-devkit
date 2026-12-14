'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AppShell, type Freshness } from '@/components/shell/app-shell';
import { Panel } from '@/components/ui/panel';
import { StaleBanner, StatePanel } from '@/components/ui/state-panel';
import { SURF_REQUEST_HEADER, type ApiSuccess, type SafeApiError } from '@/lib/api-types';
import {
  RESEARCH_API_PATH,
  RESEARCH_QUERY_PATTERN,
  RESEARCH_REQUEST_TAG,
  type ResearchApiResponse,
  type ResearchData,
} from '@/lib/research-types';
import { createResearchHttpError, createResearchNetworkError, isSafeApiError } from '@/lib/research-ui';
import { ResearchBriefs } from './research-briefs';
import { ResearchOverview } from './research-overview';

const QUICK_LOOKUPS = ['Bitcoin', 'Ethereum', 'Solana', 'Uniswap', 'Aave'] as const;

export function ResearchView() {
  const [queryInput, setQueryInput] = useState('');
  const [activeQuery, setActiveQuery] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [response, setResponse] = useState<ApiSuccess<ResearchData> | null>(null);
  const [error, setError] = useState<SafeApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => () => abortRef.current?.abort(), []);

  const loadResearch = useCallback(async (q: string, forceRefresh: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++reqIdRef.current;
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams({ q });
      if (forceRefresh) params.set('refresh', '1');
      const res = await fetch(`${RESEARCH_API_PATH}?${params.toString()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json', [SURF_REQUEST_HEADER]: RESEARCH_REQUEST_TAG },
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
      setValidationError('Enter a project name or ticker, e.g. Ethereum, SOL or Aave.');
      return;
    }
    if (!RESEARCH_QUERY_PATTERN.test(trimmed)) {
      setValidationError('Use 1–48 letters, digits, spaces, “.”, “_” or “-”, starting with a letter or digit.');
      return;
    }
    setValidationError(null);
    setQueryInput(trimmed);
    // A different project: drop the old one so its report never shows under the new name.
    if (trimmed.toLowerCase() !== (activeQuery ?? '').toLowerCase()) setResponse(null);
    setActiveQuery(trimmed);
    void loadResearch(trimmed, false);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    runSearch(queryInput);
  };

  const refresh = useCallback(() => {
    if (activeQuery) void loadResearch(activeQuery, true);
  }, [activeQuery, loadResearch]);

  const shown =
    response && activeQuery !== null && response.data.query.toLowerCase() === activeQuery.toLowerCase() ? response : null;
  const data = shown?.data ?? null;

  const freshness: Freshness = loading
    ? { status: 'loading' }
    : shown && error
      ? { status: 'stale', fetchedAt: shown.fetchedAt }
      : shown
        ? { status: 'live', fetchedAt: shown.fetchedAt, cacheTtlMs: shown.cacheTtlMs }
        : activeQuery
          ? { status: 'unavailable' }
          : { status: 'idle', label: 'Search a project' };

  return (
    <AppShell
      appName="Research"
      crumb={data ? `${data.project.name}${data.project.symbol ? ` · ${data.project.symbol}` : ''}` : 'Project lookup'}
      freshness={freshness}
      onRefresh={activeQuery ? refresh : undefined}
      refreshing={refreshing}
      refreshDisabled={loading}
    >
      <Panel label="Project search">
        <form className="rs-search" onSubmit={handleSubmit} noValidate role="search">
          <label htmlFor="research-query" className="ui-visually-hidden">
            Project name or ticker
          </label>
          <input
            id="research-query"
            type="search"
            className="ui-input rs-input"
            placeholder="Project name or ticker: Ethereum, Uniswap, SOL…"
            value={queryInput}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setQueryInput(e.target.value);
              if (validationError) setValidationError(null);
            }}
            aria-invalid={validationError !== null}
            aria-describedby={validationError ? 'research-query-error' : undefined}
          />
          <button type="submit" className="ui-button" data-variant="primary" disabled={loading}>
            {loading ? 'Looking up…' : 'Look up'}
          </button>
        </form>
        {validationError ? (
          <p id="research-query-error" className="rs-search-error ui-down" role="alert">
            {validationError}
          </p>
        ) : null}
      </Panel>

      {shown && error ? <StaleBanner shownAt={shown.fetchedAt} error={error} onRetry={refresh} retrying={refreshing} /> : null}

      {data ? (
        <>
          <ResearchOverview project={data.project} />
          <ResearchBriefs key={data.project.id} report={data.report} response={shown} onRetry={refresh} retrying={refreshing} />
        </>
      ) : loading ? (
        <Panel label="Loading the project">
          <StatePanel kind="loading" label={`Looking up ${activeQuery ?? 'the project'}`} />
        </Panel>
      ) : error ? (
        <Panel label="Lookup failed">
          {error.code === 'UNAUTHORIZED' ? (
            <StatePanel
              kind="needs-key"
              title="Project research needs an API key here"
              message="Project data works on the free daily quota, but this app is set up to use a key and none was found."
              error={error}
            />
          ) : (
            <StatePanel
              kind="error"
              title={error.code === 'NOT_FOUND' ? `No project matched “${activeQuery ?? ''}”` : undefined}
              error={error}
              onRetry={refresh}
              retrying={refreshing}
            />
          )}
        </Panel>
      ) : (
        <Panel label="Start here">
          <StatePanel
            kind="empty"
            title="Look up a project"
            message="Type a project name or ticker. You get its token figures, funding and footprint, and the analysis items Surf has written about it, each with its sources."
            actions={QUICK_LOOKUPS.map((name) => (
              <button key={name} type="button" className="ui-button" onClick={() => runSearch(name)}>
                {name}
              </button>
            ))}
          />
        </Panel>
      )}
    </AppShell>
  );
}
