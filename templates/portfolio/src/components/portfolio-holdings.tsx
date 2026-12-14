'use client';

import { useMemo, useState } from 'react';
import { PanelHead } from '@/components/ui/panel';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { StatePanel } from '@/components/ui/state-panel';
import type { SafeApiError } from '@/lib/api-types';
import { TOKEN_ROWS, type PortfolioHoldings as Holdings, type TokenHolding } from '@/lib/portfolio-types';
import { tokenKey } from '@/lib/portfolio-summary';
import { chainLabel, formatBalance, shortenAddress } from '@/lib/portfolio-ui';
import { formatPrice, formatUsd } from '@/lib/ui/format';

interface PortfolioHoldingsProps {
  holdings: Holdings;
  /** List every row the response carries instead of the largest TOKEN_ROWS. */
  showAll: boolean;
  onToggleShowAll: () => void;
  loadingAll: boolean;
  /** "Show all" failed; the top rows stay on screen. */
  allError: SafeApiError | null;
  onRetry: () => void;
}

export function PortfolioHoldings({ holdings, showAll, onToggleShowAll, loadingAll, allError, onRetry }: PortfolioHoldingsProps) {
  const [filter, setFilter] = useState('');
  const tokens = holdings.tokens;

  // Share of all token value, the rows the API left out included.
  const totalUsd = useMemo(
    () => (tokens ?? []).reduce((sum, t) => sum + (t.usdValue > 0 ? t.usdValue : 0), 0) + holdings.tokensOmittedUsd,
    [tokens, holdings.tokensOmittedUsd],
  );
  const listed = useMemo(() => (tokens ? (showAll ? tokens : tokens.slice(0, TOKEN_ROWS)) : []), [tokens, showAll]);
  const hidden = (tokens ?? []).slice(listed.length);
  const notListed = hidden.length + holdings.tokensOmitted;
  const notListedUsd = hidden.reduce((sum, t) => sum + t.usdValue, 0) + holdings.tokensOmittedUsd;
  const positions = (tokens?.length ?? 0) + holdings.tokensOmitted;

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return listed;
    return listed.filter((t) => [t.symbol, t.name ?? '', t.chain ?? ''].some((field) => field.toLowerCase().includes(q)));
  }, [listed, filter]);

  const columns = useMemo<Array<DataTableColumn<TokenHolding>>>(
    () => [
      {
        key: 'token',
        header: 'Token',
        align: 'left',
        sortValue: (t) => t.symbol.toUpperCase(),
        firstSort: 'asc',
        cell: (t) => {
          // Always named: two tokens can share a symbol (e.g. two VITALIKs).
          const name = t.name ?? shortenAddress(t.tokenAddress);
          return (
            <span className="pf-token">
              <b>{t.symbol}</b>
              <span className="pf-token-name">{name}</span>
              {t.isVerified ? null : <span className="pf-tag">unverified</span>}
              {/* Phones: name and chain on a second line, since the Chain column is hidden. */}
              <span className="pf-token-sub">
                {name} · {chainLabel(t.chain)}
              </span>
            </span>
          );
        },
      },
      { key: 'chain', header: 'Chain', hideOnMobile: true, sortValue: (t) => t.chain, firstSort: 'asc', cell: (t) => <span className="ui-muted">{chainLabel(t.chain)}</span> },
      {
        key: 'balance',
        header: 'Balance',
        hideOnMobile: true,
        sortValue: (t) => Number(t.balance),
        cell: (t) => <span title={t.balance}>{formatBalance(t.balance)}</span>,
      },
      { key: 'price', header: 'Price', sortValue: (t) => t.priceUsd, cell: (t) => formatPrice(t.priceUsd) },
      {
        key: 'value',
        header: 'Value',
        sortValue: (t) => t.usdValue,
        // Phones show whole dollars from $100 so Token, Price and Value fit in 390 px.
        cell: (t) => (
          <>
            <span className="pf-usd-full">{formatUsd(t.usdValue)}</span>
            <span className="pf-usd-short">{formatUsd(t.usdValue, t.usdValue >= 100 ? 0 : 2)}</span>
          </>
        ),
      },
      {
        key: 'share',
        header: 'Share',
        hideOnMobile: true,
        sortValue: (t) => t.usdValue,
        cell: (t) => {
          const pct = totalUsd > 0 ? (t.usdValue / totalUsd) * 100 : 0;
          return (
            <span className="pf-share">
              <span className="pf-share-track" aria-hidden="true">
                <span style={{ width: `${Math.min(100, pct)}%` }} />
              </span>
              {pct.toFixed(1)}%
            </span>
          );
        },
      },
    ],
    [totalUsd],
  );

  if (tokens === null) {
    return (
      <>
        <PanelHead title="Holdings" />
        <StatePanel kind="partial" message="The token list didn’t load. That is not an empty wallet." onRetry={onRetry} />
      </>
    );
  }
  if (tokens.length === 0) {
    return (
      <>
        <PanelHead title="Holdings" />
        <StatePanel kind="empty" title="No tokens in this wallet" message="The API reports no priced token balances for this address on any supported EVM chain." />
      </>
    );
  }

  return (
    <>
      <PanelHead title="Holdings">
        <span className="ui-label">
          {listed.length.toLocaleString('en-US')} of {positions.toLocaleString('en-US')}
        </span>
        <span className="ui-spacer" />
        <input
          type="search"
          className="pf-filter"
          aria-label="Filter holdings by token or chain"
          placeholder="Filter token or chain"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </PanelHead>
      <DataTable
        caption="Token holdings"
        rows={rows}
        rowKey={tokenKey}
        columns={columns}
        defaultSort={{ key: 'value', direction: 'desc' }}
        stickyHeader
        empty={`No listed holding matches “${filter.trim()}”.`}
      />
      {allError ? (
        <StatePanel kind="partial" message={`The full list didn’t load: ${allError.title}.`} onRetry={onToggleShowAll} retrying={loadingAll} />
      ) : notListed > 0 ? (
        <div className="ui-notice">
          <span>
            + {notListed.toLocaleString('en-US')} small {notListed === 1 ? 'position' : 'positions'} · {formatUsd(notListedUsd)} · not listed
          </span>
          <span className="ui-spacer" />
          {/* Past MAX_TOKENS_ALL (5,000) rows the API returns no more; then there is nothing left to show. */}
          {showAll ? null : (
            <button type="button" className="ui-button" onClick={onToggleShowAll} disabled={loadingAll}>
              {loadingAll ? 'Loading…' : 'Show all'}
            </button>
          )}
        </div>
      ) : showAll && tokens.length > TOKEN_ROWS ? (
        <div className="ui-notice">
          <span>All {tokens.length.toLocaleString('en-US')} positions listed</span>
          <span className="ui-spacer" />
          <button type="button" className="ui-button" onClick={onToggleShowAll}>
            Top {TOKEN_ROWS} only
          </button>
        </div>
      ) : null}
    </>
  );
}
