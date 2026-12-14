'use client';

import { useState, type ReactNode } from 'react';
import { ChartFrame } from '@/components/ui/chart-frame';
import { Delta } from '@/components/ui/delta';
import { Cells } from '@/components/ui/panel';
import { StatePanel } from '@/components/ui/state-panel';
import type { NetWorth24h, NetWorthPoint, PortfolioData } from '@/lib/portfolio-types';
import { formatSpacing, portfolioConclusion, sampleSpacingMs } from '@/lib/portfolio-summary';
import { changeVsBaseline, heroReading, pickNetWorthHeadline } from '@/lib/portfolio-ui';
import { formatAxisUsd, formatSignedPercent, formatSignedUsd, formatUsd, formatUtcClock, formatUtcDateTime } from '@/lib/ui/format';

const DAY_MS = 86_400_000;
const pointTime = (p: NetWorthPoint) => p.time;
const pointValue = (p: NetWorthPoint) => p.usdValue;

/** Figures on the left (net worth, 24h ago, basis, positions, samples), the 24h curve on the right. */
export function PortfolioOverview({ data, onRetry, retrying }: { data: PortfolioData; onRetry: () => void; retrying: boolean }) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const holdings = data.holdings.status === 'ok' ? data.holdings.value : null;
  const netWorth = data.netWorth.status === 'ok' ? data.netWorth.value : null;
  const points = netWorth?.points ?? [];
  const inspected = activeIndex !== null ? (points[activeIndex] ?? null) : null;

  // Headline, 24h change and curve end come from the same history sample; the
  // detail total (no timestamp) gets its own row. Null stays "—", never $0.
  const headline = pickNetWorthHeadline(holdings, netWorth);
  const hero = heroReading(headline, inspected);
  const sentence = holdings ? portfolioConclusion(holdings) : null;
  const spacing = sampleSpacingMs(points);
  const positions = holdings?.tokens ? holdings.tokens.length + holdings.tokensOmitted : null;
  const entity = holdings?.labels?.entityName ?? null;

  return (
    <Cells columns="340px minmax(0, 1fr)" mobileColumns="minmax(0, 1fr)">
      <div className="pf-figs">
        <div className="pf-figs-main">
          <div className="pf-figs-top">
            <span className="ui-label">Net worth</span>
            <span className="ui-label">
              {inspected
                ? `at ${formatUtcDateTime(hero.asOf)}`
                : hero.asOf !== null
                  ? `as of ${formatUtcDateTime(hero.asOf)}`
                  : hero.usd !== null
                    ? 'holdings snapshot, untimed'
                    : null}
            </span>
          </div>
          <div className="ui-hero-value">{formatUsd(hero.usd)}</div>
          <div className="pf-change">
            <ChangeLine netWorth={netWorth} failed={data.netWorth.status === 'error'} inspected={inspected} />
          </div>
          {sentence ? <p className="ui-conclusion">{sentence}</p> : null}
        </div>
        <dl className="pf-kv">
          <Row label="24h ago" title={netWorth?.baselineTime ? formatUtcDateTime(netWorth.baselineTime) : undefined}>
            {formatUsd(netWorth?.startUsd)}
          </Row>
          {headline.detailUsd !== null ? (
            <Row label="Holdings total" title="A separate /v1/wallet/detail snapshot without a timestamp; it can differ from the history by a few percent.">
              {formatUsd(headline.detailUsd)}
              <span className="ui-label"> untimed</span>
            </Row>
          ) : null}
          <Row label="Change basis">includes transfers</Row>
          <Row label="Positions">{positions === null ? '—' : `${positions.toLocaleString('en-US')} ${positions === 1 ? 'token' : 'tokens'}`}</Row>
          <Row label="Samples">{points.length > 0 ? `${points.length}${spacing !== null ? ` · ${formatSpacing(spacing)}` : ''}` : '—'}</Row>
          {entity ? <Row label="Entity">{entity}</Row> : null}
        </dl>
      </div>
      <div className="pf-chart-cell">
        <div className="pf-chart-top ui-label">Net worth, last 24 hours</div>
        <NetWorthChart data={data} netWorth={netWorth} activeIndex={activeIndex} onActiveIndexChange={setActiveIndex} onRetry={onRetry} retrying={retrying} />
      </div>
    </Cells>
  );
}

function Row({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  return (
    <div className="pf-kv-row" title={title}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The change under the big number: the 24h change, or the inspected sample against the 24h-ago sample. */
function ChangeLine({ netWorth, failed, inspected }: { netWorth: NetWorth24h | null; failed: boolean; inspected: NetWorthPoint | null }) {
  if (failed || !netWorth) return <span className="ui-label">24h change unavailable: the value history didn’t load.</span>;
  if (inspected) {
    if (inspected.time === netWorth.baselineTime) return <span className="ui-label">The 24h-ago sample the change is measured from</span>;
    const change = changeVsBaseline(netWorth, inspected);
    if (!change) return <span className="ui-label">No 24h-ago sample to compare with</span>;
    return (
      <>
        <Delta value={change.usd} format="usd" />
        {change.pct !== null ? <Delta value={change.pct} /> : null}
        <span className="ui-label">vs 24h ago</span>
      </>
    );
  }
  if (netWorth.changeUsd === null) {
    return netWorth.points.length > 0 ? <span className="ui-label">No 24h change yet: no sample from 24 hours before the latest one.</span> : null;
  }
  return (
    <>
      <Delta value={netWorth.changeUsd} format="usd" />
      {netWorth.changePct !== null ? <Delta value={netWorth.changePct} /> : <span className="ui-label">% n/a, 24h ago was $0</span>}
      <span className="ui-label">24h</span>
    </>
  );
}

interface NetWorthChartProps {
  data: PortfolioData;
  netWorth: NetWorth24h | null;
  activeIndex: number | null;
  onActiveIndexChange: (index: number | null) => void;
  onRetry: () => void;
  retrying: boolean;
}

function NetWorthChart({ data, netWorth, activeIndex, onActiveIndexChange, onRetry, retrying }: NetWorthChartProps) {
  if (data.netWorth.status === 'error') {
    return <StatePanel kind="error" title="The value history didn’t load" error={data.netWorth.error} onRetry={onRetry} retrying={retrying} />;
  }
  if (!netWorth || netWorth.points.length === 0) {
    return (
      <StatePanel
        kind="empty"
        title="No value history"
        message="The API returned no net-worth samples for this wallet, so no curve is drawn."
      />
    );
  }
  const { points } = netWorth;
  const first = points[0];
  const last = points[points.length - 1];
  if (points.length === 1 || !first || !last) {
    return <StatePanel kind="short-history" title="One sample so far" message="The curve appears once the API returns a second sample." />;
  }

  const startUsd = netWorth.startUsd;
  const shortHistory = netWorth.baselineTime === null;
  const chart = (
    <ChartFrame
      points={points}
      time={pointTime}
      value={pointValue}
      label={`Wallet net worth in USD, ${points.length} samples from ${formatUtcDateTime(first.time)} to ${formatUtcDateTime(last.time)}`}
      formatY={formatAxisUsd}
      formatX={formatUtcClock}
      activeIndex={activeIndex}
      onActiveIndexChange={onActiveIndexChange}
      height={300}
      baseline={startUsd !== null ? { value: startUsd, label: '24h ago' } : null}
      // Less than a day of history: leave the rest of the day dotted.
      timeDomain={shortHistory && last.time - first.time < DAY_MS ? [first.time, first.time + DAY_MS] : undefined}
      tooltip={(point) => (
        <>
          <b>{formatUsd(point.usdValue)}</b>
          <div>{formatUtcDateTime(point.time)}</div>
          <div>{describePoint(netWorth, point)}</div>
        </>
      )}
    />
  );

  if (!shortHistory) return chart;
  const hours = Math.max(1, Math.round((last.time - first.time) / 3_600_000));
  return (
    <StatePanel
      kind="short-history"
      title={`${hours} h of history`}
      message="The 24h change appears once there is a sample from 24 hours before the latest one."
    >
      {chart}
    </StatePanel>
  );
}

/** What a sample means for the tooltip: its change against the 24h-ago sample. */
function describePoint(netWorth: NetWorth24h, point: NetWorthPoint): string {
  if (point.time === netWorth.baselineTime) return '24h ago: the change is measured from here';
  const change = changeVsBaseline(netWorth, point);
  if (!change) return 'No 24h-ago sample to compare with';
  const pct = change.pct !== null ? ` (${formatSignedPercent(change.pct)})` : '';
  return `${formatSignedUsd(change.usd)}${pct} vs 24h ago`;
}
