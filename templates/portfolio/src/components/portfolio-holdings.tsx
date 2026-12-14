'use client';

import { useMemo, useState } from 'react';
import type { ApiSection } from '@/lib/api-types';
import type { PortfolioHoldings } from '@/lib/portfolio-types';
import {
  formatBalanceString,
  formatTokenPrice,
  formatUsd,
  shortenAddress,
  tokenMonogram,
} from '@/lib/portfolio-ui';

interface PortfolioHoldingsTableProps {
  holdingsSection: ApiSection<PortfolioHoldings>;
  selectedFilter: { mode: 'token' | 'chain'; value: string } | null;
  onClearFilter: () => void;
  onRetry: () => void;
}

export function PortfolioHoldingsTable({
  holdingsSection,
  selectedFilter,
  onClearFilter,
  onRetry,
}: PortfolioHoldingsTableProps) {
  const [search, setSearch] = useState('');

  const holdings = holdingsSection.status === 'ok' ? holdingsSection.value : null;
  // Unknown when the holdings request or just its token list failed; [] means the wallet really holds none.
  const tokensUnknown = holdings === null || holdings.tokens === null;
  const tokens = holdings?.tokens ?? [];

  const totalTokenUsd = useMemo(
    () =>
      tokens.reduce(
        (sum, t) => (Number.isFinite(t.usdValue) && t.usdValue > 0 ? sum + t.usdValue : sum),
        0,
      ),
    [tokens],
  );

  const visibleTokens = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tokens.filter((t) => {
      if (selectedFilter?.mode === 'token' && t.symbol.toUpperCase() !== selectedFilter.value) {
        return false;
      }
      if (
        selectedFilter?.mode === 'chain' &&
        (t.chain ?? '').toLowerCase() !== selectedFilter.value.toLowerCase()
      ) {
        return false;
      }
      if (q) {
        const sym = t.symbol.toLowerCase();
        const name = (t.name ?? '').toLowerCase();
        const chain = (t.chain ?? '').toLowerCase();
        if (!sym.includes(q) && !name.includes(q) && !chain.includes(q)) return false;
      }
      return true;
    });
  }, [tokens, selectedFilter, search]);

  return (
    <section className="ledger-card" aria-label="Token holdings ledger">
      <div className="card-head">
        <div>
          <span className="card-kicker mono">Positions</span>
          <h2 className="card-title">
            Holdings Ledger{' '}
            <span className="pill mono" style={{ marginLeft: 6 }}>
              {tokensUnknown ? '—' : `${visibleTokens.length} / ${tokens.length}`}
            </span>
          </h2>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {selectedFilter ? (
            <button type="button" className="refresh-btn" onClick={onClearFilter}>
              Filter: {selectedFilter.value} ×
            </button>
          ) : null}
          <input
            type="search"
            className="lookup-input"
            aria-label="Filter holdings by token or chain"
            placeholder="Filter token or chain…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ flex: '0 1 220px', minWidth: 160, padding: '7px 11px', fontSize: 12.5 }}
          />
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
      ) : tokensUnknown ? (
        <div className="empty-ledger" role="status" style={{ border: 0, padding: '28px 12px' }}>
          <p className="empty-ledger-title" style={{ fontSize: 15 }}>
            Token list unavailable
          </p>
          <p className="empty-ledger-desc">
            The token breakdown failed to load for this request. It does not mean the wallet holds
            no tokens.
          </p>
          <button type="button" className="refresh-btn" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : visibleTokens.length === 0 ? (
        <div className="empty-ledger" style={{ border: 0, padding: '28px 12px' }}>
          <p className="empty-ledger-title" style={{ fontSize: 15 }}>
            {tokens.length === 0 ? 'No token positions reported' : 'No positions match current filter'}
          </p>
          <p className="empty-ledger-desc">
            {tokens.length === 0
              ? 'This wallet returned zero priced token holdings.'
              : 'Clear the search or allocation filter to view all holdings.'}
          </p>
          {selectedFilter || search ? (
            <button
              type="button"
              className="refresh-btn"
              onClick={() => {
                setSearch('');
                onClearFilter();
              }}
            >
              Reset filter
            </button>
          ) : null}
        </div>
      ) : (
        <div className="table-scroll">
          <table className="holdings-table">
            <thead>
              <tr>
                <th scope="col">Asset</th>
                <th scope="col">Chain</th>
                <th scope="col" className="num">
                  Balance
                </th>
                <th scope="col" className="num">
                  Price
                </th>
                <th scope="col" className="num">
                  Value
                </th>
                <th scope="col" className="num">
                  Share
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleTokens.map((token, idx) => {
                const weightPct =
                  totalTokenUsd > 0 && token.usdValue > 0
                    ? (token.usdValue / totalTokenUsd) * 100
                    : 0;
                return (
                  <tr key={`${token.chain ?? 'unknown'}:${token.tokenAddress}:${idx}`}>
                    <td>
                      <div className="holding-identity">
                        <span className="holding-monogram mono" aria-hidden="true">
                          {tokenMonogram(token.symbol)}
                        </span>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <strong className="mono">{token.symbol}</strong>
                            {token.isVerified ? (
                              <span className="pill pill-navy" style={{ padding: '1px 6px', fontSize: 10 }}>
                                Verified
                              </span>
                            ) : null}
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            {token.name ?? shortenAddress(token.tokenAddress)}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="pill mono">{token.chain ?? '—'}</span>
                    </td>
                    <td className="num mono" title={token.balance}>
                      {formatBalanceString(token.balance)}
                    </td>
                    <td className="num mono" style={{ color: 'var(--text-secondary)' }}>
                      {formatTokenPrice(token.priceUsd)}
                    </td>
                    <td className="num mono" style={{ fontWeight: 650 }}>
                      {formatUsd(token.usdValue)}
                    </td>
                    <td className="num mono">
                      <span className="weight-cell">
                        <span className="weight-track" aria-hidden="true">
                          <span
                            className="weight-fill"
                            style={{ width: `${Math.min(100, weightPct)}%` }}
                          />
                        </span>
                        <span style={{ minWidth: 42, textAlign: 'right' }}>
                          {weightPct.toFixed(1)}%
                        </span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {holdings && holdings.tokensOmitted > 0 ? (
        <p className="pnl-note" role="note">
          Showing the {tokens.length} largest positions; {holdings.tokensOmitted} more{' '}
          {holdings.tokensOmitted === 1 ? 'token is' : 'tokens are'} held but not listed here.
        </p>
      ) : null}
    </section>
  );
}
