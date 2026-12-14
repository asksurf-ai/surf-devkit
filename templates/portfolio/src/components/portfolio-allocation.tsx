'use client';

import { useMemo, useState } from 'react';
import type { ApiSection } from '@/lib/api-types';
import type { PortfolioHoldings } from '@/lib/portfolio-types';
import {
  buildChainAllocation,
  buildTokenAllocation,
  formatUsd,
  type AllocationSlice,
} from '@/lib/portfolio-ui';

interface PortfolioAllocationCardProps {
  holdingsSection: ApiSection<PortfolioHoldings>;
  selectedFilter: { mode: 'token' | 'chain'; value: string } | null;
  onSelectFilter: (next: { mode: 'token' | 'chain'; value: string } | null) => void;
  onRetry: () => void;
}

const RADIUS = 68;
const STROKE_WIDTH = 24;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function PortfolioAllocationCard({
  holdingsSection,
  selectedFilter,
  onSelectFilter,
  onRetry,
}: PortfolioAllocationCardProps) {
  const [mode, setMode] = useState<'token' | 'chain'>('token');
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const holdings = holdingsSection.status === 'ok' ? holdingsSection.value : null;

  const tokenSlices = useMemo(
    () => (holdings?.tokens ? buildTokenAllocation(holdings.tokens) : []),
    [holdings],
  );
  const chainSlices = useMemo(
    () => (holdings?.chains ? buildChainAllocation(holdings.chains) : []),
    [holdings],
  );

  const slices: AllocationSlice[] = mode === 'token' ? tokenSlices : chainSlices;
  // Null means this part of the upstream response failed: not the same as an empty wallet.
  const breakdownFailed =
    holdings !== null && (mode === 'token' ? holdings.tokens : holdings.chains) === null;
  const totalUsd = useMemo(
    () => slices.reduce((sum, s) => sum + s.usdValue, 0),
    [slices],
  );

  const activeSlice = useMemo(() => {
    if (hoveredId) {
      return slices.find((s) => s.id === hoveredId) ?? null;
    }
    if (selectedFilter && selectedFilter.mode === mode) {
      return slices.find((s) => s.filterValue === selectedFilter.value) ?? null;
    }
    return null;
  }, [hoveredId, mode, selectedFilter, slices]);

  const segments = useMemo(() => {
    let offset = 0;
    return slices.map((slice) => {
      const length = (slice.sharePct / 100) * CIRCUMFERENCE;
      const seg = { slice, length, offset };
      offset += length;
      return seg;
    });
  }, [slices]);

  const toggleSlice = (slice: AllocationSlice) => {
    if (!slice.filterValue) return;
    if (selectedFilter?.mode === mode && selectedFilter.value === slice.filterValue) {
      onSelectFilter(null);
    } else {
      onSelectFilter({ mode, value: slice.filterValue });
    }
  };

  return (
    <section className="ledger-card" aria-label="Asset allocation breakdown">
      <div className="card-head">
        <div>
          <span className="card-kicker mono">Asset Distribution</span>
          <h2 className="card-title">
            {mode === 'token' ? 'Allocation by Token' : 'Allocation by Chain'}
          </h2>
        </div>

        <div
          role="group"
          aria-label="Allocation grouping"
          style={{
            display: 'inline-flex',
            gap: 4,
            padding: 3,
            borderRadius: 7,
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-hairline)',
          }}
        >
          {(['token', 'chain'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              aria-pressed={mode === m}
              style={{
                border: 0,
                padding: '4px 10px',
                borderRadius: 5,
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
                background: mode === m ? 'var(--bg-surface)' : 'transparent',
                color: mode === m ? 'var(--text-primary)' : 'var(--text-muted)',
                boxShadow: mode === m ? '0 1px 2px rgba(15,23,42,0.08)' : 'none',
              }}
            >
              {m === 'token' ? 'Tokens' : 'Chains'}
            </button>
          ))}
        </div>
      </div>

      {holdingsSection.status === 'error' ? (
        <div className="error-banner warning" role="alert" aria-live="polite">
          <div className="error-banner-body">
            <div className="error-banner-head">
              <span className="error-code-badge mono">
                {holdingsSection.error.code} · {holdingsSection.error.status}
              </span>
              <span className="error-title">{holdingsSection.error.title}</span>
              {!holdingsSection.error.retryable ? (
                <span className="pill mono">Action required</span>
              ) : null}
            </div>
            <p className="error-message">{holdingsSection.error.message}</p>
            <p className="error-hint">{holdingsSection.error.hint}</p>
          </div>
          {holdingsSection.error.retryable ? (
            <button type="button" className="refresh-btn" onClick={onRetry}>
              Retry
            </button>
          ) : null}
        </div>
      ) : breakdownFailed ? (
        <div className="empty-ledger" role="status" style={{ border: 0, padding: '28px 12px' }}>
          <p className="empty-ledger-title" style={{ fontSize: 14 }}>
            {mode === 'token' ? 'Token' : 'Chain'} breakdown unavailable
          </p>
          <p className="empty-ledger-desc" style={{ fontSize: 12.5 }}>
            This part of the wallet data failed to load, so the allocation is unknown, not empty.
          </p>
          <button type="button" className="refresh-btn" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : slices.length === 0 ? (
        <div className="empty-ledger" style={{ border: 0, padding: '28px 12px' }}>
          <p className="empty-ledger-title" style={{ fontSize: 14 }}>
            No priced {mode === 'token' ? 'token balances' : 'chain balances'}
          </p>
          <p className="empty-ledger-desc" style={{ fontSize: 12.5 }}>
            This wallet has no positive USD balances to plot for the selected grouping.
          </p>
        </div>
      ) : (
        <div className="allocation-body">
          <div className="donut-wrap">
            <svg
              className="donut-svg"
              viewBox="0 0 184 184"
              role="img"
              aria-label={`Asset allocation donut chart with ${slices.length} slices`}
            >
              <circle
                cx="92"
                cy="92"
                r={RADIUS}
                fill="none"
                stroke="#e2e8f0"
                strokeWidth={STROKE_WIDTH}
              />
              {segments.map(({ slice, length, offset }) => {
                const isActive =
                  hoveredId === slice.id ||
                  (selectedFilter?.mode === mode &&
                    selectedFilter.value === slice.filterValue);
                return (
                  <circle
                    key={slice.id}
                    className="donut-slice"
                    cx="92"
                    cy="92"
                    r={RADIUS}
                    fill="none"
                    stroke={slice.color}
                    strokeWidth={isActive ? STROKE_WIDTH + 4 : STROKE_WIDTH}
                    strokeDasharray={`${Math.max(0, length - 1.5)} ${CIRCUMFERENCE}`}
                    strokeDashoffset={-offset}
                    transform="rotate(-90 92 92)"
                    opacity={activeSlice && activeSlice.id !== slice.id ? 0.52 : 1}
                    onMouseEnter={() => setHoveredId(slice.id)}
                    onMouseLeave={() => setHoveredId((prev) => (prev === slice.id ? null : prev))}
                    onClick={() => toggleSlice(slice)}
                  />
                );
              })}

              <text
                x="92"
                y="86"
                textAnchor="middle"
                fill="#0f172a"
                fontSize="14"
                fontWeight="700"
                fontFamily="var(--font-mono)"
              >
                {activeSlice ? `${activeSlice.sharePct.toFixed(1)}%` : `${slices.length} ${mode === 'token' ? 'grp' : 'ch'}`}
              </text>
              <text
                x="92"
                y="105"
                textAnchor="middle"
                fill="#64748b"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {activeSlice ? activeSlice.label : formatUsd(totalUsd)}
              </text>
            </svg>
          </div>

          <ul className="allocation-list">
            {slices.map((slice) => {
              const isSelected =
                selectedFilter?.mode === mode && selectedFilter.value === slice.filterValue;
              return (
                <li key={slice.id}>
                  <button
                    type="button"
                    className={`allocation-item${isSelected ? ' active' : ''}`}
                    onMouseEnter={() => setHoveredId(slice.id)}
                    onMouseLeave={() => setHoveredId((prev) => (prev === slice.id ? null : prev))}
                    onClick={() => toggleSlice(slice)}
                    disabled={!slice.filterValue}
                    aria-pressed={isSelected}
                  >
                    <span className="alloc-left">
                      <span
                        className="alloc-swatch"
                        style={{ backgroundColor: slice.color }}
                        aria-hidden="true"
                      />
                      <span style={{ fontWeight: 600 }}>{slice.label}</span>
                    </span>
                    <span className="alloc-right mono">
                      <span style={{ color: 'var(--text-secondary)' }}>
                        {formatUsd(slice.usdValue)}
                      </span>
                      <span style={{ fontWeight: 650, minWidth: 46, textAlign: 'right' }}>
                        {slice.sharePct.toFixed(1)}%
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
