'use client';

import { useMemo, useState } from 'react';
import type { ApiSection } from '@/lib/api-types';
import type { KolRow } from '@/lib/social-types';
import {
  entityMonogram,
  formatCompactCount,
  formatKolHandle,
  formatScore,
  formatSignedCompactUsd,
} from '@/lib/social-ui';

interface SocialKolPanelProps {
  section: ApiSection<KolRow[]> | null;
  loading: boolean;
  onRetry: () => void;
}

type KolFilter = 'all' | 'smart' | 'bigv';
type KolSort = 'rank' | 'smartScore' | 'followers' | 'pnl90dUsd';

export function SocialKolPanel({ section, loading, onRetry }: SocialKolPanelProps) {
  const [filter, setFilter] = useState<KolFilter>('all');
  const [sortBy, setSortBy] = useState<KolSort>('rank');

  const rows = section?.status === 'ok' ? section.value : [];

  const visible = useMemo(() => {
    const filtered = rows.filter((row) => {
      if (filter === 'smart' && !row.isSmart) return false;
      if (filter === 'bigv' && !row.isBigV) return false;
      return true;
    });

    return filtered.slice().sort((a, b) => {
      if (sortBy === 'rank') return a.rank - b.rank;
      if (sortBy === 'followers') return b.followers - a.followers || a.rank - b.rank;
      const va = sortBy === 'smartScore' ? a.smartScore : a.pnl90dUsd;
      const vb = sortBy === 'smartScore' ? b.smartScore : b.pnl90dUsd;
      if (va === null && vb === null) return a.rank - b.rank;
      if (va === null) return 1;
      if (vb === null) return -1;
      return vb - va || a.rank - b.rank;
    });
  }, [rows, filter, sortBy]);

  return (
    <section className="radar-panel" aria-label="Smart money KOL ranking">
      <div className="radar-panel-head">
        <div>
          <h2 className="radar-panel-title">
            <span>Smart-Money KOL Ranking</span>
            <span className="pill pill-violet mono">{visible.length}</span>
          </h2>
          <span className="radar-panel-sub">Composite board · Global ranking</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <div className="segmented" role="group" aria-label="Filter KOL cohort">
            {(
              [
                ['all', 'All'],
                ['smart', 'Smart'],
                ['bigv', 'Big V'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={`segmented-btn${filter === val ? ' active' : ''}`}
                aria-pressed={filter === val}
                onClick={() => setFilter(val)}
                style={{ padding: '4px 8px', fontSize: 11 }}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            aria-label="Sort KOL ranking"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as KolSort)}
            style={{
              padding: '5px 8px',
              borderRadius: 6,
              border: '1px solid var(--border-strong)',
              background: 'var(--bg-surface)',
              color: 'var(--text-primary)',
              fontSize: 11.5,
            }}
          >
            <option value="rank">Sort: Rank</option>
            <option value="smartScore">Sort: Smart Score</option>
            <option value="followers">Sort: Followers</option>
            <option value="pnl90dUsd">Sort: 90D PnL</option>
          </select>
        </div>
      </div>

      <div className="radar-panel-body">
        {loading && !section ? (
          <>
            <div className="skeleton" style={{ height: 68 }} />
            <div className="skeleton" style={{ height: 68 }} />
            <div className="skeleton" style={{ height: 68 }} />
            <div className="skeleton" style={{ height: 68 }} />
          </>
        ) : section?.status === 'error' ? (
          <div className="error-banner warning" role="alert" aria-live="polite">
            <div className="error-banner-body">
              <div className="error-banner-head">
                <span className="error-code-badge mono">
                  {section.error.code} · {section.error.status}
                </span>
                <span className="error-title">{section.error.title}</span>
                {!section.error.retryable ? (
                  <span className="pill mono">Action required</span>
                ) : null}
              </div>
              <p className="error-message">{section.error.message}</p>
              <p className="error-hint">{section.error.hint}</p>
            </div>
            {section.error.retryable ? (
              <button type="button" className="refresh-btn" onClick={onRetry}>
                Retry
              </button>
            ) : null}
          </div>
        ) : visible.length === 0 ? (
          <div className="panel-empty">
            <p className="panel-empty-title">
              {rows.length === 0 ? 'No KOL rankings returned' : 'No KOLs match this cohort'}
            </p>
            <p className="panel-empty-desc">
              {rows.length === 0
                ? 'The upstream smart-money board returned an empty list.'
                : 'Switch cohort back to All to view the full board.'}
            </p>
          </div>
        ) : (
          visible.map((kol) => {
            const handleInfo = formatKolHandle(kol.handle);
            const pnlColor =
              kol.pnl90dUsd === null
                ? 'var(--text-muted)'
                : kol.pnl90dUsd > 0
                  ? 'var(--up)'
                  : kol.pnl90dUsd < 0
                    ? 'var(--down)'
                    : 'var(--text-secondary)';

            return (
              <div key={`${kol.rank}:${kol.handle}`} className="kol-row">
                <div className="kol-left">
                  <span className="kol-rank mono">#{kol.rank}</span>
                  <span className="entity-monogram kol mono" aria-hidden="true">
                    {entityMonogram(kol.name, kol.handle)}
                  </span>
                  <div className="kol-meta">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="kol-name">{kol.name}</span>
                      {kol.verified ? (
                        <span className="pill pill-teal" style={{ padding: '1px 5px', fontSize: 9.5 }}>
                          Verified
                        </span>
                      ) : null}
                      {kol.isSmart ? (
                        <span className="pill pill-violet" style={{ padding: '1px 5px', fontSize: 9.5 }}>
                          Smart
                        </span>
                      ) : null}
                      {kol.isBigV ? (
                        <span className="pill" style={{ padding: '1px 5px', fontSize: 9.5 }}>
                          Big V
                        </span>
                      ) : null}
                    </div>
                    <div className="kol-handle mono">
                      {handleInfo.isFomo ? `FOMO · ${handleInfo.display}` : handleInfo.display} ·{' '}
                      {formatCompactCount(kol.followers)} followers ({formatCompactCount(kol.smartFollowers)}{' '}
                      smart)
                    </div>
                    {kol.risks.length > 0 ? (
                      <div style={{ marginTop: 4, display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        {kol.risks.slice(0, 3).map((risk) => (
                          <span
                            key={risk}
                            className="pill mono"
                            style={{
                              padding: '1px 6px',
                              fontSize: 9.5,
                              color: 'var(--warn)',
                              borderColor: 'var(--warn-border)',
                              background: 'var(--warn-soft)',
                            }}
                          >
                            {risk}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="kol-stats mono">
                  <div className="kol-metric">
                    <span className="kol-metric-val">{formatScore(kol.compositeScore)}</span>
                    <span className="kol-metric-lbl">Score</span>
                  </div>
                  {kol.pnl90dUsd !== null ? (
                    <div className="kol-metric">
                      <span className="kol-metric-val" style={{ color: pnlColor }}>
                        {formatSignedCompactUsd(kol.pnl90dUsd)}
                      </span>
                      <span className="kol-metric-lbl">90D PnL</span>
                    </div>
                  ) : (
                    <div className="kol-metric">
                      <span className="kol-metric-val">{formatScore(kol.smartScore)}</span>
                      <span className="kol-metric-lbl">Smart</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
