import { Cells } from '@/components/ui/panel';
import { StatePanel } from '@/components/ui/state-panel';
import type { PortfolioHoldings } from '@/lib/portfolio-types';
import { chainAllocation, tokenAllocation, type AllocationBar } from '@/lib/portfolio-summary';
import { formatUsd } from '@/lib/ui/format';

/** "By token" and "By chain" side by side (stacked on phones). */
export function PortfolioAllocation({ holdings, onRetry, retrying }: { holdings: PortfolioHoldings; onRetry: () => void; retrying: boolean }) {
  return (
    <Cells columns="repeat(2, minmax(0, 1fr))" mobileColumns="minmax(0, 1fr)">
      <AllocationCell
        title="By token"
        bars={tokenAllocation(holdings)}
        failed={holdings.tokens === null}
        failedMessage="The token list didn’t load. That is not an empty wallet."
        onRetry={onRetry}
        retrying={retrying}
      />
      <AllocationCell
        title="By chain"
        bars={chainAllocation(holdings.chains)}
        failed={holdings.chains === null}
        failedMessage="The chain breakdown didn’t load. That is not an empty wallet."
        onRetry={onRetry}
        retrying={retrying}
      />
    </Cells>
  );
}

interface AllocationCellProps {
  title: string;
  bars: AllocationBar[] | null;
  failed: boolean;
  failedMessage: string;
  onRetry: () => void;
  retrying: boolean;
}

function AllocationCell({ title, bars, failed, failedMessage, onRetry, retrying }: AllocationCellProps) {
  return (
    <section className="pf-alloc" aria-label={title}>
      <h2>{title}</h2>
      {failed ? (
        <StatePanel kind="partial" message={failedMessage} onRetry={onRetry} retrying={retrying} />
      ) : bars ? (
        <ol className="pf-bars">
          {bars.map((bar, rank) => (
            <li key={bar.key} className="pf-bar" data-rest={bar.rest || undefined}>
              <span className="pf-bar-label" title={bar.detail ? `${bar.label} · ${bar.detail}` : bar.label}>
                {bar.label}
                {bar.detail ? <span className="ui-label"> {bar.detail}</span> : null}
              </span>
              <span className="pf-bar-track" aria-hidden="true">
                {/* One hue, lighter by rank; the folded rest is neutral grey (see globals.css). */}
                <span style={{ width: `${bar.sharePct}%`, opacity: bar.rest ? undefined : Math.max(0.4, 1 - rank * 0.1) }} />
              </span>
              <span className="pf-bar-pct">{bar.sharePct.toFixed(1)}%</span>
              <span className="pf-bar-usd">{formatUsd(bar.usdValue, bar.usdValue >= 100 ? 0 : 2)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="pf-alloc-empty ui-label">Nothing with a USD value to split.</p>
      )}
    </section>
  );
}
