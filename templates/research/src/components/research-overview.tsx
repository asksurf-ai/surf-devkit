'use client';

import { DataTable } from '@/components/ui/data-table';
import { Delta } from '@/components/ui/delta';
import { Cell, Cells, Panel, PanelHead, Stat } from '@/components/ui/panel';
import type { FundingRound, ResearchProject, TokenFundamentals } from '@/lib/research-types';
import {
  circulatingPercent,
  footprintRows,
  type FootprintRow,
  formatCompactUsd,
  formatUtcDate,
  researchConclusion,
} from '@/lib/research-summary';
import { formatCompact, formatPrice, formatSignedPercent, toneOf } from '@/lib/ui/format';

const FOUR_UP = 'repeat(4, minmax(0, 1fr))';
const TWO_UP = 'repeat(2, minmax(0, 1fr))';

/** Panel one: who the project is, its token figures, then capital and footprint. */
export function ResearchOverview({ project }: { project: ResearchProject }) {
  const token = project.token;
  const sentence = researchConclusion(token);
  const footprint = footprintRows(project);

  return (
    <Panel label={`${project.name} overview`}>
      <Cells>
        <Cell className="rs-head">
          <div className="rs-title-row">
            <h2 className="rs-name">{project.name}</h2>
            {project.symbol ? <span className="ui-label">{project.symbol}</span> : null}
            <span className="ui-spacer" />
            {token ? <span className="ui-label">Price · 24h</span> : null}
          </div>
          {token ? (
            <div className="rs-quote">
              <span className="ui-hero-value">{formatPrice(token.priceUsd)}</span>
              <Delta value={token.change24hPct} className="rs-quote-delta" />
            </div>
          ) : (
            <p className="ui-muted rs-no-token">No token market data for this project.</p>
          )}
          {sentence ? <p className="ui-conclusion">{sentence}</p> : null}
          {project.description ? <p className="rs-description">{project.description}</p> : null}
          {project.tags.length > 0 ? (
            <ul className="rs-tags" aria-label="Tags">
              {project.tags.slice(0, 8).map((tag) => (
                <li key={tag} className="rs-tag">
                  {tag}
                </li>
              ))}
            </ul>
          ) : null}
        </Cell>
      </Cells>

      {token ? <KeyFigures token={token} /> : null}

      {footprint.length > 0 ? (
        <>
          <PanelHead title="Capital & footprint" />
          {/* Short values and lists in separate rows, so every row is full and no cell is left empty. */}
          <FootprintCells rows={footprint.filter((row) => !LIST_ROWS.has(row.key))} mobileMax={2} />
          <FootprintCells rows={footprint.filter((row) => LIST_ROWS.has(row.key))} mobileMax={1} />
        </>
      ) : null}

      {project.fundingRounds.length > 0 ? <FundingRounds rounds={project.fundingRounds} /> : null}
    </Panel>
  );
}

const LIST_ROWS: ReadonlySet<FootprintRow['key']> = new Set(['chains', 'exchanges']);

function FootprintCells({ rows, mobileMax }: { rows: readonly FootprintRow[]; mobileMax: number }) {
  if (rows.length === 0) return null;
  return (
    <Cells
      columns={`repeat(${rows.length}, minmax(0, 1fr))`}
      mobileColumns={`repeat(${Math.min(rows.length, mobileMax)}, minmax(0, 1fr))`}
    >
      {rows.map((row, index) => (
        // On a phone an odd last cell takes the whole row instead of leaving a gap.
        <Cell key={row.key} className={index === rows.length - 1 && rows.length % mobileMax === 1 ? 'rs-span-mobile' : undefined}>
          <div className="ui-label" title={row.hint}>
            {row.label}
            {row.hint ? <span className="ui-visually-hidden"> ({row.hint})</span> : null}
          </div>
          <div className="rs-kv-value">{row.value}</div>
          {row.detail ? <div className="ui-label">{row.detail}</div> : null}
        </Cell>
      ))}
    </Cells>
  );
}

function KeyFigures({ token }: { token: TokenFundamentals }) {
  const share = circulatingPercent(token);
  return (
    <Cells columns={FOUR_UP} mobileColumns={TWO_UP}>
      <Stat label="Market cap" value={formatCompactUsd(token.marketCapUsd)} />
      <Stat label="Fully diluted value" value={formatCompactUsd(token.fdvUsd)} />
      <Stat label="24h volume" value={formatCompactUsd(token.volume24hUsd)} />
      <Stat
        label="Circulating supply"
        value={formatCompact(token.circulatingSupply)}
        sub={token.totalSupply ? `of ${formatCompact(token.totalSupply)} total${share !== null ? ` · ${share.toFixed(1)}%` : ''}` : null}
      />
      <Stat label="All-time high" value={formatPrice(token.allTimeHighUsd)} sub={token.allTimeHighTime !== null ? formatUtcDate(token.allTimeHighTime) : null} />
      <Stat label="All-time low" value={formatPrice(token.allTimeLowUsd)} sub={token.allTimeLowTime !== null ? formatUtcDate(token.allTimeLowTime) : null} />
      <Stat label="7d change" value={formatSignedPercent(token.change7dPct)} tone={toneOf(token.change7dPct)} />
      <Stat label="30d change" value={formatSignedPercent(token.change30dPct)} tone={toneOf(token.change30dPct)} />
    </Cells>
  );
}

const roundKey = (round: FundingRound, index: number) => `${index}:${round.roundName}`;

function FundingRounds({ rounds }: { rounds: readonly FundingRound[] }) {
  const indexed = rounds.map((round, index) => ({ round, index }));
  return (
    <>
      <PanelHead title={`Funding rounds · ${rounds.length}`} />
      <DataTable
        caption="Funding rounds"
        rows={indexed}
        rowKey={({ round, index }) => roundKey(round, index)}
        columns={[
          { key: 'round', header: 'Round', align: 'left', cell: ({ round }) => round.roundName },
          { key: 'date', header: 'Date', align: 'left', cell: ({ round }) => round.date ?? <span className="ui-label">Not reported</span> },
          { key: 'amount', header: 'Amount', cell: ({ round }) => formatCompactUsd(round.amountUsd) },
          { key: 'valuation', header: 'Valuation', hideOnMobile: true, cell: ({ round }) => formatCompactUsd(round.valuationUsd) },
          {
            key: 'investors',
            header: 'Investors',
            hideOnMobile: true,
            cell: ({ round }) => (round.investorCount === null ? <span className="ui-label">Not listed</span> : round.investorCount),
          },
        ]}
      />
    </>
  );
}
