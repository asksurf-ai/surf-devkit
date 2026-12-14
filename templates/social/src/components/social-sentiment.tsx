'use client';

import { useMemo } from 'react';
import type { ApiSection } from '@/lib/api-types';
import type { Sentiment } from '@/lib/social-types';
import {
  buildFearGreedSparkPath,
  formatPriceUsd,
  formatUtcTime,
  sentimentColor,
} from '@/lib/social-ui';

interface SocialSentimentPanelProps {
  section: ApiSection<Sentiment> | null;
  loading: boolean;
  onRetry: () => void;
}

export function SocialSentimentPanel({
  section,
  loading,
  onRetry,
}: SocialSentimentPanelProps) {
  const sentiment = section?.status === 'ok' ? section.value : null;

  const stats = useMemo(() => {
    if (!sentiment || sentiment.history.length === 0) {
      return { min: null as number | null, max: null as number | null, delta30d: null as number | null };
    }
    const first = sentiment.history[0];
    if (!first) return { min: null, max: null, delta30d: null };
    let min = first.value;
    let max = first.value;
    for (let i = 1; i < sentiment.history.length; i += 1) {
      const pt = sentiment.history[i];
      if (!pt) continue;
      if (pt.value < min) min = pt.value;
      if (pt.value > max) max = pt.value;
    }
    return {
      min,
      max,
      delta30d: sentiment.latest.value - first.value,
    };
  }, [sentiment]);

  if (loading && !section) {
    return (
      <section className="sentiment-panel" aria-label="Loading market sentiment">
        <div className="skeleton" style={{ width: 220, height: 120 }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%' }}>
          <div className="skeleton" style={{ width: '40%', height: 22 }} />
          <div className="sentiment-metrics">
            <div className="skeleton" style={{ height: 64 }} />
            <div className="skeleton" style={{ height: 64 }} />
            <div className="skeleton" style={{ height: 64 }} />
          </div>
        </div>
      </section>
    );
  }

  if (section?.status === 'error') {
    return (
      <section className="error-banner warning" role="alert" aria-live="polite">
        <div className="error-banner-body">
          <div className="error-banner-head">
            <span className="error-code-badge mono">
              {section.error.code} · {section.error.status}
            </span>
            <span className="error-title">Market Sentiment · {section.error.title}</span>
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
      </section>
    );
  }

  if (!sentiment) {
    return null;
  }

  const value = Math.max(0, Math.min(100, sentiment.latest.value));
  const color = sentimentColor(value);
  // Semi-circle needle angle: 180 deg (left, 0) to 0 deg (right, 100)
  const rad = ((180 - value * 1.8) * Math.PI) / 180;
  const cx = 110;
  const cy = 104;
  const needleLen = 68;
  const nx = cx + needleLen * Math.cos(rad);
  const ny = cy - needleLen * Math.sin(rad);

  const sparkPath = buildFearGreedSparkPath(sentiment.history, 180, 42);

  return (
    <section className="sentiment-panel" aria-label="Market Fear and Greed sentiment">
      <div className="gauge-box">
        <svg
          className="gauge-svg"
          viewBox="0 0 220 124"
          role="img"
          aria-label={`BTC Fear and Greed Index: ${value} out of 100 (${sentiment.latest.classification})`}
        >
          {/* 5 colored sentiment bands across the semi-circle */}
          <path
            d="M 24 104 A 86 86 0 0 1 196 104"
            fill="none"
            stroke="rgba(148, 210, 200, 0.14)"
            strokeWidth="14"
            strokeLinecap="round"
          />
          <path
            d="M 24 104 A 86 86 0 0 1 196 104"
            fill="none"
            stroke={color}
            strokeWidth="14"
            strokeLinecap="round"
            strokeDasharray={`${(value / 100) * 270.2} 271`}
          />
          <line
            x1={cx}
            y1={cy}
            x2={nx}
            y2={ny}
            stroke="#ecf5f4"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <circle cx={cx} cy={cy} r="5" fill={color} stroke="#070c10" strokeWidth="2" />
          <text
            x={cx}
            y={cy - 18}
            textAnchor="middle"
            fill="#ecf5f4"
            fontSize="26"
            fontWeight="750"
            fontFamily="var(--font-mono)"
          >
            {value}
          </text>
          <text
            x="22"
            y="120"
            textAnchor="middle"
            fill="#647d7b"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            0
          </text>
          <text
            x="198"
            y="120"
            textAnchor="middle"
            fill="#647d7b"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            100
          </text>
        </svg>
        <span
          className="pill mono"
          style={{ color, borderColor: color, background: 'rgba(255,255,255,0.03)' }}
        >
          {sentiment.latest.classification}
        </span>
      </div>

      <div className="sentiment-details">
        <div className="sentiment-head">
          <div>
            <h2 className="sentiment-heading">BTC Fear &amp; Greed Index</h2>
            <span className="radar-panel-sub mono">
              Global market sentiment · Updated {formatUtcTime(sentiment.latest.time)}
            </span>
          </div>

          {sparkPath ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="radar-panel-sub mono">30D Trend</span>
              <svg
                width="180"
                height="42"
                viewBox="0 0 180 42"
                role="img"
                aria-label={`30-day Fear and Greed history across ${sentiment.history.length} observations`}
              >
                <line
                  x1="4"
                  y1="21"
                  x2="176"
                  y2="21"
                  stroke="rgba(148, 210, 200, 0.14)"
                  strokeDasharray="2 3"
                />
                <path
                  d={sparkPath}
                  fill="none"
                  stroke={color}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          ) : null}
        </div>

        <div className="sentiment-metrics">
          <div className="signal-stat">
            <span className="signal-stat-label">30D Range</span>
            <span className="signal-stat-value mono">
              {stats.min !== null && stats.max !== null ? `${stats.min} – ${stats.max}` : '—'}
            </span>
          </div>

          <div className="signal-stat">
            <span className="signal-stat-label">30D Net Shift</span>
            <span
              className="signal-stat-value mono"
              style={{
                color:
                  stats.delta30d === null
                    ? undefined
                    : stats.delta30d > 0
                      ? 'var(--up)'
                      : stats.delta30d < 0
                        ? 'var(--down)'
                        : undefined,
              }}
            >
              {stats.delta30d !== null
                ? `${stats.delta30d > 0 ? '+' : ''}${stats.delta30d} pts`
                : '—'}
            </span>
          </div>

          <div className="signal-stat">
            <span className="signal-stat-label">BTC Reference</span>
            <span className="signal-stat-value mono">
              {formatPriceUsd(sentiment.latest.btcPriceUsd)}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
