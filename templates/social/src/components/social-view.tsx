'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppShell, type Freshness } from '@/components/shell/app-shell';
import { Panel } from '@/components/ui/panel';
import { StaleBanner, StatePanel } from '@/components/ui/state-panel';
import { SURF_REQUEST_HEADER, type ApiSuccess, type SafeApiError } from '@/lib/api-types';
import { SOCIAL_API_PATH, SOCIAL_REQUEST_TAG, type SocialApiResponse, type SocialData, type SocialRange } from '@/lib/social-types';
import { createSocialHttpError, createSocialNetworkError, isSafeApiError } from '@/lib/social-ui';
import { SocialBoards } from './social-boards';
import { SocialSentiment } from './social-sentiment';

export function SocialView() {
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
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const params = new URLSearchParams({ range: targetRange });
      if (forceRefresh) params.set('refresh', '1');
      const res = await fetch(`${SOCIAL_API_PATH}?${params.toString()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json', [SURF_REQUEST_HEADER]: SOCIAL_REQUEST_TAG },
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
    void loadSocial(range, false);
    return () => abortRef.current?.abort();
  }, [range, loadSocial]);

  const refresh = useCallback(() => void loadSocial(range, true), [loadSocial, range]);

  // Sentiment and KOLs do not depend on the range, so they stay on screen while
  // another range loads; the trending list waits for its own range.
  const data = response?.data ?? null;
  const trending = data && data.range === range ? data.trending : null;

  const freshness: Freshness =
    loading && !response
      ? { status: 'loading' }
      : response && error
        ? { status: 'stale', fetchedAt: response.fetchedAt }
        : response
          ? { status: 'live', fetchedAt: response.fetchedAt, cacheTtlMs: response.cacheTtlMs }
          : { status: 'unavailable' };

  return (
    <AppShell appName="Social" crumb="Sentiment · trending · KOLs" freshness={freshness} onRefresh={refresh} refreshing={refreshing} refreshDisabled={loading}>
      {response && error ? <StaleBanner shownAt={response.fetchedAt} error={error} onRetry={refresh} retrying={refreshing} /> : null}

      {data ? (
        <>
          <SocialSentiment section={data.sentiment} onRetry={refresh} retrying={refreshing} />
          <SocialBoards
            trending={trending}
            trendingLoading={loading}
            trendingError={error}
            kols={data.kols}
            range={range}
            onRangeChange={setRange}
            response={response}
            onRetry={refresh}
            retrying={refreshing}
          />
        </>
      ) : error && !loading ? (
        <Panel label="Social data">
          {error.code === 'UNAUTHORIZED' ? (
            <StatePanel
              kind="needs-key"
              title="Social data needs an API key here"
              message="These endpoints work on the free daily quota, but this app is set up to use a key and none was found."
              error={error}
            />
          ) : (
            <StatePanel kind="error" title="The social snapshot didn’t load" error={error} onRetry={refresh} retrying={refreshing} />
          )}
        </Panel>
      ) : (
        <>
          <Panel label="Loading the Fear & Greed Index">
            <StatePanel kind="loading" label="Loading the Fear & Greed Index" />
          </Panel>
          <Panel label="Loading trending projects and KOLs">
            <StatePanel kind="loading" label="Loading trending projects and KOLs" />
          </Panel>
        </>
      )}
    </AppShell>
  );
}
