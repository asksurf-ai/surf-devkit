'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell, MetaFooter, type Freshness } from '@/components/shell/app-shell';
import { ChartFrame } from '@/components/ui/chart-frame';
import { Delta } from '@/components/ui/delta';
import { Cell, Cells, Panel, Stat } from '@/components/ui/panel';
import { RangeBar } from '@/components/ui/range-bar';
import { StaleBanner, StatePanel } from '@/components/ui/state-panel';
import { SURF_REQUEST_HEADER, type ApiSuccess, type SafeApiError } from '@/lib/api-types';
import {
  DAY_MS,
  changeOver24h,
  describeSample,
  starterConclusion,
  summarizeSeries,
  type DayChange,
  type SeriesSummary,
} from '@/lib/starter-summary';
import { PRICE_API_PATH, PRICE_REQUEST_TAG, type PriceApiResponse, type PricePoint, type StarterPriceData } from '@/lib/starter-types';
import { createNetworkError, createUnexpectedHttpError, isSafeApiError } from '@/lib/starter-ui';
import {
  formatNumber,
  formatSignedNumber,
  formatSignedPercent,
  formatSignedUsd,
  formatUtcDateTime,
  formatUtcDay,
  toneOf,
} from '@/lib/ui/format';

const pointTime = (p: PricePoint) => p.time;
const pointPrice = (p: PricePoint) => p.price;
const formatAxis = (v: number) => formatNumber(v, 0);

export function StarterPriceView() {
  const [response, setResponse] = useState<ApiSuccess<StarterPriceData> | null>(null);
  const [error, setError] = useState<SafeApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef(0);

  const loadPrice = useCallback(async (forceRefresh: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++reqIdRef.current;
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const res = await fetch(forceRefresh ? `${PRICE_API_PATH}?refresh=1` : PRICE_API_PATH, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json', [SURF_REQUEST_HEADER]: PRICE_REQUEST_TAG },
        signal: controller.signal,
      });
      const body = (await res.json().catch(() => null)) as PriceApiResponse | null;
      if (controller.signal.aborted || reqId !== reqIdRef.current) return;

      if (body && body.ok === true && body.data) {
        setResponse(body);
        setError(null);
        setActiveIndex(null);
      } else if (body && body.ok === false && isSafeApiError(body.error)) {
        setError(body.error);
      } else {
        setError(createUnexpectedHttpError(res.status));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (reqId !== reqIdRef.current) return;
      setError(createNetworkError(PRICE_API_PATH));
    } finally {
      if (!controller.signal.aborted && reqId === reqIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPrice(false);
    return () => abortRef.current?.abort();
  }, [loadPrice]);

  const refresh = useCallback(() => void loadPrice(true), [loadPrice]);

  const data = response?.data ?? null;
  const points = useMemo(() => data?.points ?? [], [data]);
  const summary = useMemo(() => summarizeSeries(points), [points]);
  const dayChange = useMemo(() => changeOver24h(points), [points]);
  const sentence = useMemo(() => (data ? starterConclusion(data) : null), [data]);

  const freshness: Freshness =
    loading && !response
      ? { status: 'loading' }
      : response && error
        ? { status: 'stale', fetchedAt: response.fetchedAt }
        : response
          ? { status: 'live', fetchedAt: response.fetchedAt, cacheTtlMs: response.cacheTtlMs }
          : { status: 'unavailable' };

  return (
    <AppShell appName="Starter" crumb="BTC · 30 days" freshness={freshness} onRefresh={refresh} refreshing={refreshing} refreshDisabled={loading}>
      {response && error ? (
        <StaleBanner shownAt={response.fetchedAt} error={error} onRetry={refresh} retrying={refreshing} />
      ) : null}

      <Panel label="Bitcoin price, last 30 days">
        {data && summary ? (
          <PriceSheet
            data={data}
            summary={summary}
            dayChange={dayChange}
            sentence={sentence}
            activeIndex={activeIndex}
            onActiveIndexChange={setActiveIndex}
          />
        ) : error && !loading ? (
          <StatePanel kind="error" title="The BTC price didn’t load" error={error} onRetry={refresh} retrying={refreshing} />
        ) : (
          <StatePanel kind="loading" label="Loading the BTC price" />
        )}
        <MetaFooter source={response?.source} authModeHint={response?.authModeHint} fetchedAt={response?.fetchedAt} cached={response?.cached}>
          {data ? <span>{points.length} samples · BTC/USD</span> : null}
        </MetaFooter>
      </Panel>
    </AppShell>
  );
}

interface PriceSheetProps {
  data: StarterPriceData;
  summary: SeriesSummary;
  dayChange: DayChange | null;
  sentence: string | null;
  activeIndex: number | null;
  onActiveIndexChange: (index: number | null) => void;
}

function PriceSheet({ data, summary, dayChange, sentence, activeIndex, onActiveIndexChange }: PriceSheetProps) {
  const { points, days } = data;
  const active = activeIndex !== null ? (points[activeIndex] ?? null) : null;
  const shown = active ?? summary.latest;
  const first = points[0];
  // Less than a day of samples: draw what exists and leave the rest of the day dashed.
  const shortHistory = first !== undefined && summary.latest.time - first.time < DAY_MS;
  const changeAbs = summary.latest.price - summary.open.price;

  return (
    <>
      <Cells>
        <Cell>
          <div className="starter-quote-top">
            <span className="starter-name">Bitcoin</span>
            <span className="ui-label">BTC/USD</span>
            <span className="ui-spacer" />
            <span className="ui-label">{active ? formatUtcDateTime(active.time) : '24h'}</span>
          </div>
          <div className="ui-hero-value">{formatNumber(shown.price)}</div>
          <div className="starter-change">
            {active ? (
              <span className="ui-muted">{describeSample(active, summary, days)}</span>
            ) : dayChange ? (
              <>
                <Delta value={dayChange.abs} format={(v) => formatSignedNumber(v)} />
                <Delta value={dayChange.pct} />
              </>
            ) : (
              <span className="ui-label">The 24h change appears once a full day of samples exists.</span>
            )}
          </div>
          {sentence ? <p className="ui-conclusion">{sentence}</p> : null}
          <RangeBar value={summary.latest.price} low={summary.low.price} high={summary.high.price} format={(v) => formatNumber(v)} />
        </Cell>
      </Cells>

      {points.length > 1 ? (
        <ChartFrame
          points={points}
          time={pointTime}
          value={pointPrice}
          label={`BTC price in USD, last ${days} days`}
          formatY={formatAxis}
          formatX={formatUtcDay}
          activeIndex={activeIndex}
          onActiveIndexChange={onActiveIndexChange}
          timeDomain={shortHistory && first ? [first.time, first.time + DAY_MS] : undefined}
          tooltip={(point) => (
            <>
              <b>${formatNumber(point.price)}</b>
              <div>{formatUtcDateTime(point.time)}</div>
              <div>{describeSample(point, summary, days)}</div>
            </>
          )}
        />
      ) : (
        <StatePanel
          kind="short-history"
          title="One sample so far"
          message={`The ${days}-day line and range appear once the API returns a second sample.`}
        />
      )}

      <Cells columns="repeat(4, minmax(0, 1fr))" mobileColumns="repeat(2, minmax(0, 1fr))">
        <Stat label={`${days}D open`} value={formatNumber(summary.open.price)} sub={formatUtcDateTime(summary.open.time)} />
        <Stat label={`${days}D high`} value={formatNumber(summary.high.price)} sub={formatUtcDateTime(summary.high.time)} />
        <Stat label={`${days}D low`} value={formatNumber(summary.low.price)} sub={formatUtcDateTime(summary.low.time)} />
        <Stat
          label={`${days}D change`}
          value={formatSignedPercent(data.changePct)}
          tone={toneOf(data.changePct)}
          sub={points.length > 1 ? formatSignedUsd(changeAbs) : null}
        />
      </Cells>
    </>
  );
}
