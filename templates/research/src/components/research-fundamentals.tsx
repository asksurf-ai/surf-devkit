'use client';

import type { ResearchProject } from '@/lib/research-types';
import {
  formatCompactNumber,
  formatCompactUsd,
  formatPriceUsd,
  formatSignedPct,
  formatUtcDate,
} from '@/lib/research-ui';

interface ResearchFundamentalsPanelProps {
  project: ResearchProject;
}

export function ResearchFundamentalsPanel({ project }: ResearchFundamentalsPanelProps) {
  const token = project.token;

  const pctClass = (val: number | null) =>
    val === null ? '' : val > 0 ? ' up' : val < 0 ? ' down' : '';

  return (
    <aside style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <section className="fundamentals-sheet" aria-label="Token fundamentals">
        <div className="section-heading">
          <span className="section-heading-text">Fundamentals</span>
          {project.tgeStatus ? (
            <span className="pill mono">TGE: {project.tgeStatus}</span>
          ) : null}
        </div>

        {token ? (
          <dl className="metric-dl">
            <div className="metric-row">
              <dt className="metric-dt">Spot Price</dt>
              <dd className="metric-dd mono">{formatPriceUsd(token.priceUsd)}</dd>
            </div>
            <div className="metric-row">
              <dt className="metric-dt">Market Cap</dt>
              <dd className="metric-dd mono">{formatCompactUsd(token.marketCapUsd)}</dd>
            </div>
            <div className="metric-row">
              <dt className="metric-dt">Fully Diluted Valuation</dt>
              <dd className="metric-dd mono">{formatCompactUsd(token.fdvUsd)}</dd>
            </div>
            <div className="metric-row">
              <dt className="metric-dt">24h Volume</dt>
              <dd className="metric-dd mono">{formatCompactUsd(token.volume24hUsd)}</dd>
            </div>
            <div className="metric-row">
              <dt className="metric-dt">24h / 7d / 30d Change</dt>
              <dd className="metric-dd mono">
                <span className={`delta-inline${pctClass(token.change24hPct)}`}>
                  {formatSignedPct(token.change24hPct)}
                </span>
                {' · '}
                <span className={`delta-inline${pctClass(token.change7dPct)}`}>
                  {formatSignedPct(token.change7dPct)}
                </span>
                {' · '}
                <span className={`delta-inline${pctClass(token.change30dPct)}`}>
                  {formatSignedPct(token.change30dPct)}
                </span>
              </dd>
            </div>
            <div className="metric-row">
              <dt className="metric-dt">Circulating / Total Supply</dt>
              <dd className="metric-dd mono">
                {formatCompactNumber(token.circulatingSupply)} /{' '}
                {formatCompactNumber(token.totalSupply)}
              </dd>
            </div>
            <div className="metric-row">
              <dt className="metric-dt">All-Time High</dt>
              <dd className="metric-dd mono">
                {formatPriceUsd(token.allTimeHighUsd)}
                {token.allTimeHighTime ? (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 400 }}>
                    {formatUtcDate(token.allTimeHighTime)}
                  </div>
                ) : null}
              </dd>
            </div>
            <div className="metric-row">
              <dt className="metric-dt">All-Time Low</dt>
              <dd className="metric-dd mono">
                {formatPriceUsd(token.allTimeLowUsd)}
                {token.allTimeLowTime ? (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 400 }}>
                    {formatUtcDate(token.allTimeLowTime)}
                  </div>
                ) : null}
              </dd>
            </div>
          </dl>
        ) : (
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
            No live token market metrics reported for this project.
          </p>
        )}
      </section>

      <section className="fundamentals-sheet" aria-label="Funding and ecosystem profile">
        <div className="section-heading">
          <span className="section-heading-text">Capital &amp; Footprint</span>
          {project.totalRaiseUsd !== null ? (
            <span className="pill mono">Raised {formatCompactUsd(project.totalRaiseUsd)}</span>
          ) : null}
        </div>

        <dl className="metric-dl">
          {project.xHandle || project.xFollowers !== null ? (
            <div className="metric-row">
              <dt className="metric-dt">X / Social Presence</dt>
              <dd className="metric-dd mono">
                {project.xHandle ? `@${project.xHandle.replace(/^@/, '')}` : '—'}
                {project.xFollowers !== null ? (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 400 }}>
                    {formatCompactNumber(project.xFollowers)} followers
                  </div>
                ) : null}
              </dd>
            </div>
          ) : null}

          {project.chains.length > 0 ? (
            <div className="metric-row">
              <dt className="metric-dt" title="Chains with a listed token contract, including wrapped tokens">
                Token Contracts On
              </dt>
              <dd className="metric-dd" style={{ fontWeight: 500, fontSize: 12.5 }}>
                {project.chains.slice(0, 6).join(', ')}
              </dd>
            </div>
          ) : null}

          <div className="metric-row">
            <dt className="metric-dt">Listed Exchanges</dt>
            <dd className="metric-dd" style={{ fontWeight: 500, fontSize: 12.5 }}>
              {project.exchanges.length > 0 ? project.exchanges.slice(0, 6).join(', ') : '—'}
            </dd>
          </div>
        </dl>

        {project.fundingRounds.length > 0 ? (
          <div>
            <div
              className="mono"
              style={{
                fontSize: 11,
                fontWeight: 650,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'var(--text-muted)',
                marginBottom: 8,
              }}
            >
              Funding Rounds ({project.fundingRounds.length})
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {project.fundingRounds.slice(0, 6).map((round, idx) => (
                <div
                  key={`${round.roundName}-${round.date ?? idx}`}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 6,
                    border: '1px solid var(--border-rule)',
                    background: 'var(--bg-canvas)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 10,
                    fontSize: 12.5,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{round.roundName}</div>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {round.date ?? 'Date unreported'} ·{' '}
                      {round.investorCount === null
                        ? 'Investors undisclosed'
                        : `${round.investorCount} investor${round.investorCount === 1 ? '' : 's'}`}
                    </div>
                  </div>
                  <div className="mono" style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 650 }}>{formatCompactUsd(round.amountUsd)}</div>
                    {round.valuationUsd !== null ? (
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        Val {formatCompactUsd(round.valuationUsd)}
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </section>
    </aside>
  );
}
