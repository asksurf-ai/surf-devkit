'use client';

import { useMemo, useState } from 'react';
import { MetaFooter } from '@/components/shell/app-shell';
import { DataTable } from '@/components/ui/data-table';
import { Delta } from '@/components/ui/delta';
import { Panel, PanelHead } from '@/components/ui/panel';
import { Segmented } from '@/components/ui/segmented';
import { StatePanel } from '@/components/ui/state-panel';
import type { ApiSection, ApiSuccess, SafeApiError } from '@/lib/api-types';
import { barShare, boardMax, kolHandle, riskLabel, trendingChange, trendingName } from '@/lib/social-summary';
import { SOCIAL_RANGES, type KolRow, type SocialData, type SocialRange, type TrendingProject } from '@/lib/social-types';
import { formatScore, formatSignedCompactUsd } from '@/lib/social-ui';
import { formatCompact, formatUtcDateTime, toneOf } from '@/lib/ui/format';

type Board = 'trending' | 'kols';

interface SocialBoardsProps {
  /** Null while the selected range is loading or after it failed. */
  trending: ApiSection<TrendingProject[]> | null;
  trendingLoading: boolean;
  /** Why the selected range has no data, when its load failed. */
  trendingError: SafeApiError | null;
  kols: ApiSection<KolRow[]>;
  range: SocialRange;
  onRangeChange: (range: SocialRange) => void;
  response: ApiSuccess<SocialData> | null;
  onRetry: () => void;
  retrying: boolean;
}

/** Panel two: trending projects and KOLs side by side; on a phone, one at a time behind tabs. */
export function SocialBoards({ trending, trendingLoading, trendingError, kols, range, onRangeChange, response, onRetry, retrying }: SocialBoardsProps) {
  const [board, setBoard] = useState<Board>('trending');
  const trendingCount = trending?.status === 'ok' ? trending.value.length : null;
  const kolCount = kols.status === 'ok' ? kols.value.length : null;

  return (
    <Panel label="Trending projects and KOLs">
      <div className="sc-tabs">
        <Segmented
          label="Board"
          value={board}
          onChange={setBoard}
          options={[
            { value: 'trending', label: 'Trending projects' },
            { value: 'kols', label: 'KOLs' },
          ]}
        />
      </div>
      <div className="sc-boards" data-board={board}>
        <section className="sc-board" data-name="trending" aria-label="Trending projects">
          <PanelHead title="Trending projects">
            <span className="ui-label">Surf heat score</span>
            <span className="ui-spacer" />
            <Segmented label="Heat window" value={range} onChange={onRangeChange} options={SOCIAL_RANGES.map((r) => ({ value: r, label: r.toUpperCase() }))} />
          </PanelHead>
          {trending === null ? (
            trendingLoading ? (
              <StatePanel kind="loading" label={`Loading trending projects for ${range}`} />
            ) : (
              <StatePanel
                kind="partial"
                message={`Trending projects for ${range} didn’t load${trendingError ? `: ${trendingError.title}` : ''}.`}
                onRetry={trendingError?.retryable ? onRetry : undefined}
                retrying={retrying}
              />
            )
          ) : trending.status === 'error' ? (
            <StatePanel kind="partial" message={`Trending projects didn’t load: ${trending.error.title}.`} onRetry={trending.error.retryable ? onRetry : undefined} retrying={retrying} />
          ) : (
            <TrendingTable rows={trending.value} range={range} />
          )}
        </section>
        <section className="sc-board" data-name="kols" aria-label="KOL ranking">
          <PanelHead title="KOLs">
            <span className="ui-label">Composite: trading skill and reach</span>
          </PanelHead>
          {kols.status === 'error' ? (
            <StatePanel kind="partial" message={`KOL ranking didn’t load: ${kols.error.title}.`} onRetry={kols.error.retryable ? onRetry : undefined} retrying={retrying} />
          ) : (
            <KolTable rows={kols.value} />
          )}
        </section>
      </div>
      <MetaFooter source={response?.source} authModeHint={response?.authModeHint} fetchedAt={response?.fetchedAt} cached={response?.cached}>
        {trendingCount !== null && kolCount !== null ? <span>{trendingCount} projects · {kolCount} KOLs</span> : null}
      </MetaFooter>
    </Panel>
  );
}

/** A bar with the score next to it. No bar for a missing score. */
function ScoreBar({ share, text }: { share: number | null; text: string }) {
  return (
    <span className="sc-bar">
      <span className="sc-bar-track" aria-hidden="true">
        {share !== null ? <span className="sc-bar-fill" style={{ width: `${(share * 100).toFixed(1)}%` }} /> : null}
      </span>
      <span className="sc-bar-value">{text}</span>
    </span>
  );
}

const rowRank = (rank: number | null) => <span className="sc-rank">{rank ?? '—'}</span>;

const trendingKey = ({ row, index }: { row: TrendingProject; index: number }) => `${index}:${row.projectId ?? row.symbol ?? row.name ?? ''}`;

function TrendingTable({ rows, range }: { rows: readonly TrendingProject[]; range: SocialRange }) {
  const max = useMemo(() => boardMax(rows.map((r) => r.heatScore)), [rows]);
  const indexed = useMemo(() => rows.map((row, index) => ({ row, index })), [rows]);
  // The selected row's heat breakdown shows under the table; the top project to start with.
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = indexed.find((entry) => trendingKey(entry) === selectedKey) ?? indexed[0] ?? null;
  return (
    <>
      <DataTable
        caption={`Trending projects by heat, ${range}`}
        rows={indexed}
        rowKey={trendingKey}
        onRowClick={(entry) => setSelectedKey(trendingKey(entry))}
        selectedRowKey={selected ? trendingKey(selected) : null}
        defaultSort={{ key: 'rank', direction: 'asc' }}
        empty="Surf returned no trending projects for this window."
        columns={[
          { key: 'rank', header: '#', align: 'left', sortValue: ({ row }) => row.rank, firstSort: 'asc', cell: ({ row }) => rowRank(row.rank) },
          {
            key: 'project',
            header: 'Project',
            align: 'left',
            sortValue: ({ row }) => trendingName(row).name.toLowerCase(),
            firstSort: 'asc',
            cell: ({ row }) => {
              const { name, symbol } = trendingName(row);
              return (
                <span className="sc-who">
                  <span className="sc-who-main">
                    <b>{name}</b>
                    {symbol ? <span className="ui-label">{symbol}</span> : null}
                  </span>
                  {row.driver ? <span className="sc-mobile-only ui-label">{row.driver}</span> : null}
                </span>
              );
            },
          },
          {
            key: 'driver',
            header: 'Driver',
            align: 'left',
            hideOnMobile: true,
            cell: ({ row }) => (row.driver ? <span className="sc-tag">{row.driver}</span> : <span className="ui-label">—</span>),
          },
          {
            key: 'heat',
            header: 'Heat',
            align: 'left',
            sortValue: ({ row }) => row.heatScore,
            cell: ({ row }) => <ScoreBar share={barShare(row.heatScore, max)} text={formatScore(row.heatScore)} />,
          },
          {
            key: 'change',
            header: range,
            sortValue: ({ row }) => trendingChange(row, range),
            cell: ({ row }) => {
              const change = trendingChange(row, range);
              return change === null ? <span className="ui-label">—</span> : <Delta value={change} />;
            },
          },
        ]}
      />
      {selected ? <TrendingDetail project={selected.row} /> : null}
    </>
  );
}

const DIMENSIONS = [
  ['social', 'Social'],
  ['flow', 'Flow'],
  ['movement', 'Price move'],
  ['derivative', 'Derivatives'],
] as const;

/** The selected project: what its heat is made of, and Surf's summary when there is one. */
function TrendingDetail({ project }: { project: TrendingProject }) {
  const { name } = trendingName(project);
  const dimensions = DIMENSIONS.filter(([key]) => project.dimensions[key] !== null);
  return (
    <div className="ui-cell" aria-live="polite">
      <div className="sc-detail-head">
        <b>{name}</b>
        {project.state ? <span className="sc-tag">{project.state}</span> : null}
        <span className="ui-spacer" />
        {project.updatedAt !== null ? <span className="ui-label">Scored {formatUtcDateTime(project.updatedAt)}</span> : null}
      </div>
      {dimensions.length > 0 ? (
        <dl className="sc-dims">
          {dimensions.map(([key, label]) => (
            <div key={key}>
              <dt className="ui-label">{label}</dt>
              <dd>{formatScore(project.dimensions[key])}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {project.summary ? (
        <p className="sc-detail-text">
          {project.summary} <span className="ui-label">Summary by Surf</span>
        </p>
      ) : null}
    </div>
  );
}

function KolTable({ rows }: { rows: readonly KolRow[] }) {
  const max = useMemo(() => boardMax(rows.map((r) => r.compositeScore)), [rows]);
  return (
    <DataTable
      caption="KOL ranking, composite board"
      rows={rows}
      rowKey={(row) => `${row.rank}:${row.handle}`}
      defaultSort={{ key: 'rank', direction: 'asc' }}
      empty="Surf returned no KOL ranking."
      columns={[
        { key: 'rank', header: '#', align: 'left', sortValue: (row) => row.rank, firstSort: 'asc', cell: (row) => rowRank(row.rank) },
        {
          key: 'kol',
          header: 'KOL',
          align: 'left',
          sortValue: (row) => row.name.toLowerCase(),
          firstSort: 'asc',
          cell: (row) => {
            const handle = kolHandle(row);
            const who = handle.fomo ? `FOMO · ${handle.text}` : handle.text;
            return (
              <span className="sc-who">
                <span className="sc-who-main">
                  <b>{row.name}</b>
                  {row.verified ? (
                    <span className="sc-verified" title="Verified on X">
                      ✓<span className="ui-visually-hidden"> verified</span>
                    </span>
                  ) : null}
                </span>
                <span className="ui-label sc-desktop-only">
                  {who} · {formatCompact(row.followers)} followers
                </span>
                {/* Phones have no Tags column: the tags lead the second line, then the handle. */}
                <span className="ui-label sc-mobile-only">{[...kolTags(row), who].join(' · ')}</span>
              </span>
            );
          },
        },
        {
          key: 'tags',
          header: 'Tags',
          align: 'left',
          hideOnMobile: true,
          cell: (row) => <KolTags row={row} />,
        },
        {
          key: 'score',
          header: 'Score',
          align: 'left',
          sortValue: (row) => row.compositeScore,
          cell: (row) => <ScoreBar share={barShare(row.compositeScore, max)} text={formatScore(row.compositeScore)} />,
        },
        {
          key: 'pnl',
          header: '90D PnL',
          sortValue: (row) => row.pnl90dUsd,
          cell: (row) => {
            const tone = toneOf(row.pnl90dUsd);
            return <span className={tone === 'up' ? 'ui-up' : tone === 'down' ? 'ui-down' : 'ui-label'}>{formatSignedCompactUsd(row.pnl90dUsd)}</span>;
          },
        },
      ]}
    />
  );
}

/** "Smart" and "Big V", as they apply. */
function kolRoles(row: KolRow): string[] {
  return [row.isSmart ? 'Smart' : null, row.isBigV ? 'Big V' : null].filter((t): t is string => t !== null);
}

/** Roles, then up to two upstream risk flags: the phone's second line. */
function kolTags(row: KolRow): string[] {
  return [...kolRoles(row), ...row.risks.slice(0, 2).map(riskLabel)];
}

function KolTags({ row }: { row: KolRow }) {
  const roles = kolRoles(row);
  if (roles.length === 0 && row.risks.length === 0) return <span className="ui-label">—</span>;
  return (
    <span className="sc-tags">
      {roles.map((tag) => (
        <span key={tag} className="sc-tag">
          {tag}
        </span>
      ))}
      {row.risks.slice(0, 2).map((risk) => (
        <span key={risk} className="sc-tag" data-tone="warn" title="Upstream risk flag">
          {riskLabel(risk)}
        </span>
      ))}
    </span>
  );
}
