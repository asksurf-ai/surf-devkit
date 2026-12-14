'use client';

import type { SafeMarketError } from '@/lib/market-types';

interface ErrorBannerProps {
  error: SafeMarketError;
  refreshing: boolean;
  onRetry: () => void;
}

export function ErrorBanner({ error, refreshing, onRetry }: ErrorBannerProps) {
  const isWarning = error.code === 'RATE_LIMITED' || error.code === 'NO_DATA';
  const isAuthOrQuota =
    error.code === 'UNAUTHORIZED' ||
    error.code === 'QUOTA_EXCEEDED' ||
    error.code === 'FREE_QUOTA_EXHAUSTED' ||
    error.code === 'PAID_BALANCE_ZERO' ||
    error.code === 'CONFIG_CONFLICT' ||
    error.code === 'CONFIG_ERROR';

  return (
    <section
      className={`error-banner${isWarning ? ' warning' : ''}`}
      role="alert"
      aria-live="polite"
    >
      <div className="error-banner-body">
        <div className="error-banner-head">
          <span className="error-code-badge mono">
            {error.code} · {error.status}
          </span>
          <span className="error-title">{error.title}</span>
          {isAuthOrQuota ? (
            <span className="pill mono" style={{ fontSize: 10 }}>
              Auto-retry off
            </span>
          ) : null}
        </div>
        <p className="error-message">{error.message}</p>
        <p className="error-hint">{error.hint}</p>
      </div>

      <button
        type="button"
        className="refresh-btn"
        onClick={onRetry}
        disabled={refreshing}
      >
        {refreshing ? 'Retrying…' : isAuthOrQuota ? 'Retry manually' : 'Retry'}
      </button>
    </section>
  );
}
