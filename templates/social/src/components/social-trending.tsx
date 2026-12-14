'use client';

import { useMemo, useState } from 'react';
import type { ApiSection } from '@/lib/api-types';
import type { SocialRange, TrendingProject } from '@/lib/social-types';
import {
  entityMonogram,
  formatPriceUsd,
  formatScore,
  formatSignedPct,
  formatUtcTime,
} from '@/lib/social-ui';

interface SocialTrendingPanelProps {
  section: ApiSection<TrendingProject[]> | null;
  range: SocialRange;
  loading: boolean;
  onRetry: () => void;
}

export function SocialTrendingPanel({
  section,
  range,
  loading,
  onRetry,
}: SocialTrendingPanelProps) {
  const [search, setSearch] = useState('');

  const items = section?.status === 'ok' ? section.value : [];

  const maxHeat = useMemo(() => {
    let max = 0;
    for (const item of items) {
      if (item.heatScore !== null && item.heatScore > max) {
        max = item.heatScore;
      }
    }
    return max > 0 ? max : 100;
  }, [items]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const hay = `${item.name ?? ''} ${item.symbol ?? ''} ${item.driver ?? ''} ${item.summary ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, search]);

  return (
    <section className="radar-panel" aria-label="Trending project narratives and heat signals">
      <div className="radar-panel-head">
        <div>
          <h2 className="radar-panel-title">
            <span>Trending Heat &amp; Narrative Drivers</span>
            <span className="pill pill-heat mono">{range.toUpperCase()}</span>
          </h2>
          <span className="radar-panel-sub">
            From Surf signal-score snapshots (<code className="mono">/v1/heatscore/projects</code>)
          </span>
        </div>

        <input
          type="search"
          aria-label="Filter trending projects"
          placeholder="Filter driver or project…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{
            padding: '6px 10px',
            borderRadius: 6,
            border: '1px solid var(--border-strong)',
            background: 'var(--bg-surface)',
            color: 'var(--text-primary)',
            fontSize: 12,
            minWidth: 165,
          }}
        />
      </div>

      <div className="radar-panel-body">
        {loading && !section ? (
          <>
            <div className="skeleton" style={{ height: 112 }} />
            <div className="skeleton" style={{ height: 112 }} />
            <div className="skeleton" style={{ height: 112 }} />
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
              {items.length === 0 ? 'No trending heat signals returned' : 'No matching narratives'}
            </p>
            <p className="panel-empty-desc">
              {items.length === 0
                ? 'The upstream signal-score snapshot returned an empty list.'
                : 'Try clearing your filter term.'}
            </p>
          </div>
        ) : (
          visible.map((item, idx) => {
            const pct = range === '7d' ? item.priceChange7dPct : item.priceChange24hPct;
            const pctColor =
              pct === null
                ? 'var(--text-muted)'
                : pct > 0
                  ? 'var(--up)'
                  : pct < 0
                    ? 'var(--down)'
                    : 'var(--text-secondary)';
            const heatPct =
              item.heatScore !== null ? Math.min(100, (item.heatScore / maxHeat) * 100) : 0;

            const rawDims: Array<[string, number | null]> = [
              ['Social', item.dimensions.social],
              ['Flow', item.dimensions.flow],
              ['Move', item.dimensions.movement],
              ['Deriv', item.dimensions.derivative],
            ];
            const dims = rawDims.filter(
              (entry): entry is [string, number] => entry[1] !== null,
            );

            return (
              <article
                key={`${item.projectId ?? item.symbol ?? item.name ?? idx}-${idx}`}
                className="heat-card"
              >
                <div className="heat-card-top">
                  <div className="heat-identity">
                    <span className="entity-monogram mono" aria-hidden="true">
                      {entityMonogram(item.symbol, item.name)}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div>
                        {item.rank !== null ? (
                          <span
                            className="mono"
                            style={{ fontSize: 11, color: 'var(--text-muted)', marginRight: 6 }}
                          >
                            #{item.rank}
                          </span>
                        ) : null}
                        <span className="heat-name">{item.name ?? item.symbol ?? 'Unnamed'}</span>
                        {item.symbol && item.name ? (
                          <span className="heat-symbol mono">{item.symbol}</span>
                        ) : null}
                      </div>
                      {item.driver ? <div className="heat-driver">{item.driver}</div> : null}
                    </div>
                  </div>

                  <div className="heat-meter-wrap mono">
                    {item.heatScore !== null ? (
                      <>
                        <div className="heat-meter-track" aria-hidden="true">
                          <div className="heat-meter-fill" style={{ width: `${heatPct}%` }} />
                        </div>
                        <span className="pill pill-heat">Heat {formatScore(item.heatScore)}</span>
                      </>
                    ) : null}
                  </div>
                </div>

                {item.summary ? (
                  <p className="heat-summary">{item.summary}</p>
                ) : null}

                <div className="heat-foot mono">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    {item.priceUsd !== null ? (
                      <span style={{ color: 'var(--text-primary)' }}>
                        {formatPriceUsd(item.priceUsd)}
                      </span>
                    ) : null}
                    {pct !== null ? (
                      <span style={{ color: pctColor, fontWeight: 600 }}>
                        {formatSignedPct(pct)} ({range})
                      </span>
                    ) : null}
                    {item.state ? <span className="pill">{item.state}</span> : null}
                  </div>

                  {dims.length > 0 ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      {dims.map(([label, val]) => (
                        <span key={label}>
                          {label} <strong style={{ color: 'var(--text-secondary)' }}>{formatScore(val)}</strong>
                        </span>
                      ))}
                    </div>
                  ) : item.updatedAt !== null ? (
                    <span>{formatUtcTime(item.updatedAt)}</span>
                  ) : null}
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
