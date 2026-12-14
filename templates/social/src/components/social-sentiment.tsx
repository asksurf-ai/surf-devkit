'use client';

import { useMemo, useState } from 'react';
import { ChartFrame } from '@/components/ui/chart-frame';
import { Cell, Cells, Panel, Stat } from '@/components/ui/panel';
import { RangeBar } from '@/components/ui/range-bar';
import { StatePanel } from '@/components/ui/state-panel';
import type { ApiSection } from '@/lib/api-types';
import { describeFearGreedPoint, sentimentConclusion, summarizeFearGreed, windowName } from '@/lib/social-summary';
import type { FearGreedPoint, Sentiment } from '@/lib/social-types';
import { formatPrice, formatSignedNumber, formatUtcDay, toneOf } from '@/lib/ui/format';

const pointTime = (p: FearGreedPoint) => p.time;
const pointValue = (p: FearGreedPoint) => p.value;
const formatIndex = (v: number) => String(Math.round(v));
/** The index is defined on 0–100; the axis always shows the whole scale. */
const INDEX_DOMAIN = [0, 100] as const;

interface SocialSentimentProps {
  section: ApiSection<Sentiment>;
  onRetry: () => void;
  retrying: boolean;
}

/** Panel one: the Fear & Greed reading, a sentence, its place on 0–100 and the 30-day line. */
export function SocialSentiment({ section, onRetry, retrying }: SocialSentimentProps) {
  return (
    <Panel label="Bitcoin Fear and Greed Index">
      {section.status === 'ok' ? (
        <SentimentSheet sentiment={section.value} />
      ) : (
        <StatePanel kind="error" title="The Fear & Greed Index didn’t load" error={section.error} onRetry={onRetry} retrying={retrying} />
      )}
    </Panel>
  );
}

function SentimentSheet({ sentiment }: { sentiment: Sentiment }) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const { history, latest } = sentiment;
  const summary = useMemo(() => summarizeFearGreed(history), [history]);
  const sentence = useMemo(() => sentimentConclusion(sentiment), [sentiment]);
  const active = activeIndex !== null ? (history[activeIndex] ?? null) : null;
  const shown = active ?? latest;
  const change = summary ? latest.value - summary.first.value : null;
  // "30D low"; just "Low" when the samples span less than a day (never "0D low").
  const spansDays = summary !== null && windowName(summary) !== null;
  const statLabel = (what: string) => (spansDays ? `${summary?.days}D ${what}` : `${what.charAt(0).toUpperCase()}${what.slice(1)}`);

  return (
    <>
      <Cells columns="minmax(0, 5fr) minmax(0, 7fr)" mobileColumns="minmax(0, 1fr)">
        <Cell className="sc-reading">
          <div className="sc-reading-top">
            <span className="sc-title">Fear &amp; Greed Index</span>
            <span className="ui-label">Bitcoin</span>
            <span className="ui-spacer" />
            <span className="ui-label">{formatUtcDay(shown.time)} UTC</span>
          </div>
          <div className="sc-value-row">
            <span className="ui-hero-value">{shown.value}</span>
            {active && summary ? (
              <span className="ui-muted">{describeFearGreedPoint(active, summary)}</span>
            ) : (
              <span className="sc-class">{latest.classification}</span>
            )}
          </div>
          {sentence ? <p className="ui-conclusion">{sentence}</p> : null}
          <RangeBar
            value={latest.value}
            low={INDEX_DOMAIN[0]}
            high={INDEX_DOMAIN[1]}
            format={formatIndex}
            lowLabel="Extreme fear"
            highLabel="Extreme greed"
            label="Latest reading on the 0 to 100 scale"
            band={
              summary && windowName(summary) && summary.low.value !== summary.high.value
                ? { low: summary.low.value, high: summary.high.value, label: `${windowName(summary)} range` }
                : null
            }
          />
        </Cell>
        <Cell className="sc-chart-cell">
          {history.length > 1 && summary ? (
            <ChartFrame
              points={history}
              time={pointTime}
              value={pointValue}
              label={spansDays ? `Fear and Greed Index, last ${summary.days} day${summary.days === 1 ? '' : 's'}` : 'Fear and Greed Index, last day'}
              formatY={formatIndex}
              formatX={formatUtcDay}
              domain={INDEX_DOMAIN}
              yTicks={5}
              height={232}
              compactHeight={180}
              activeIndex={activeIndex}
              onActiveIndexChange={setActiveIndex}
              tooltip={(point) => (
                <>
                  <b>{point.value}</b>
                  <div>{formatUtcDay(point.time)} UTC</div>
                  <div>{describeFearGreedPoint(point, summary)}</div>
                </>
              )}
            />
          ) : (
            <StatePanel kind="short-history" title="One reading so far" message="The 30-day line appears once the API returns a second day." />
          )}
        </Cell>
      </Cells>

      {summary ? (
        <Cells columns="repeat(4, minmax(0, 1fr))" mobileColumns="repeat(2, minmax(0, 1fr))">
          <Stat label={statLabel('low')} value={summary.low.value} sub={`${formatUtcDay(summary.low.time)} UTC`} />
          <Stat label={statLabel('high')} value={summary.high.value} sub={`${formatUtcDay(summary.high.time)} UTC`} />
          <Stat
            label={statLabel('change')}
            value={change === null ? '—' : `${formatSignedNumber(change, 0)} pts`}
            tone={toneOf(change)}
            sub={`from ${summary.first.value} on ${formatUtcDay(summary.first.time)}`}
          />
          <Stat label="BTC at the reading" value={formatPrice(latest.btcPriceUsd)} sub="As reported with the index" />
        </Cells>
      ) : null}
    </>
  );
}
