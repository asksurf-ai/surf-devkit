import 'server-only';
import {
  RESEARCH_API_PATH,
  RESEARCH_QUERY_PATTERN,
  RESEARCH_REQUEST_TAG,
  type FundingRound,
  type ReportSource,
  type ResearchData,
  type ResearchProject,
  type ResearchReport,
  type ResearchReportItem,
  type TokenFundamentals,
} from '../research-types.ts';
import { invalidDataError } from './api-errors.ts';
import { loadSection, sectionsFailure, type ApiOptions, type ParseResult } from './api-loader.ts';
import { createApiRoute, patternParam } from './api-route.ts';
import {
  finiteOrNull,
  isRecord,
  nonNegativeOrNull,
  positiveOrNull,
  readDataArray,
  readDataObject,
  secondsToMs,
  textList,
  textOrNull,
  type SurfDataGetter,
} from './surf-data.ts';

export interface ResearchParams {
  q: string;
}

export const DETAIL_FIELDS = 'overview,token_info,funding,tge_status';
export const REPORT_LIMIT = 10;

// token_info fields are optional pointers upstream: absent means no data, and a
// present 0 is a real reported zero, so 0 is kept here.
function readToken(value: unknown): TokenFundamentals | null {
  if (!isRecord(value)) return null;
  return {
    priceUsd: nonNegativeOrNull(value.price_usd),
    marketCapUsd: nonNegativeOrNull(value.market_cap_usd),
    fdvUsd: nonNegativeOrNull(value.fdv),
    volume24hUsd: nonNegativeOrNull(value.volume_24h),
    change24hPct: finiteOrNull(value.price_change_24h),
    change7dPct: finiteOrNull(value.price_change_7d),
    change30dPct: finiteOrNull(value.price_change_30d),
    circulatingSupply: nonNegativeOrNull(value.circulating_supply),
    totalSupply: nonNegativeOrNull(value.total_supply),
    allTimeHighUsd: nonNegativeOrNull(value.all_time_high),
    allTimeHighTime: secondsToMs(value.all_time_high_date),
    allTimeLowUsd: nonNegativeOrNull(value.all_time_low),
    allTimeLowTime: secondsToMs(value.all_time_low_date),
  };
}

// Funding amounts use omitempty upstream, so 0 never arrives and absent means
// unknown. An absent investor list is unknown too, not "no investors".
function readRound(raw: unknown): FundingRound | null {
  if (!isRecord(raw)) return null;
  const roundName = textOrNull(raw.round_name, 80);
  if (roundName === null) return null;
  return {
    roundName,
    amountUsd: positiveOrNull(raw.amount),
    valuationUsd: positiveOrNull(raw.valuation),
    date: textOrNull(raw.date, 40),
    investorCount: Array.isArray(raw.investors) && raw.investors.length > 0 ? raw.investors.length : null,
  };
}

/** /v1/project/detail. The project id is needed for the report lookup, so it is required. */
export function parseProjectDetail(body: unknown): ParseResult<ResearchProject> {
  const data = readDataObject(body);
  const overview = data && isRecord(data.overview) ? data.overview : null;
  const id = textOrNull(overview?.id, 64) ?? textOrNull(data?.project_id, 64);
  const name = textOrNull(overview?.name, 120) ?? textOrNull(data?.project_name, 120);
  if (data === null || id === null || name === null) {
    return { ok: false, error: invalidDataError('Project detail') };
  }
  const funding = isRecord(data.funding) ? data.funding : null;
  const tge = isRecord(data.tge_status) ? data.tge_status : null;
  const token = isRecord(data.token_info) ? data.token_info : null;

  return {
    ok: true,
    value: {
      id,
      name,
      slug: textOrNull(overview?.slug, 120) ?? textOrNull(data.project_slug, 120),
      symbol: textOrNull(data.symbol, 32) ?? textOrNull(overview?.token_symbol, 32) ?? textOrNull(token?.symbol, 32),
      description: textOrNull(overview?.description),
      chains: textList(overview?.chains, 30, 60),
      tags: textList(overview?.tags, 20, 60),
      exchanges: textList(overview?.exchanges, 30, 60),
      xHandle: textOrNull(overview?.x_handle, 60),
      // x_followers is a required integer upstream, so a missing count arrives as 0.
      xFollowers: positiveOrNull(overview?.x_followers),
      tgeStatus: textOrNull(tge?.current_status, 20) ?? textOrNull(overview?.tge_status, 20),
      token: readToken(token),
      totalRaiseUsd: positiveOrNull(funding?.total_raise),
      fundingRounds: Array.isArray(funding?.rounds)
        ? funding.rounds.flatMap((raw) => readRound(raw) ?? []).slice(0, 20)
        : [],
    },
  };
}

function readSources(value: unknown): ReportSource[] {
  return textList(value, 5, 500).flatMap((text) => {
    try {
      const url = new URL(text);
      return url.protocol === 'https:' || url.protocol === 'http:' ? [{ url: url.href, host: url.hostname }] : [];
    } catch {
      return [];
    }
  });
}

function readReportItem(raw: unknown): ResearchReportItem | null {
  if (!isRecord(raw)) return null;
  const id = textOrNull(raw.id, 80);
  const title = textOrNull(raw.title, 300);
  const publishedAt = secondsToMs(raw.timestamp);
  if (id === null || title === null || publishedAt === null) return null;
  return {
    id,
    signalType: textOrNull(raw.signal_type, 40) ?? 'unknown',
    title,
    subtitle: textOrNull(raw.subtitle, 500),
    tldr: textList(raw.tldr, 5, 500),
    publishedAt,
    sources: readSources(raw.sources),
  };
}

/** /v1/project/ai-news: Surf-generated analysis items; timestamps are Unix seconds. */
export function parseReport(body: unknown): ParseResult<ResearchReport> {
  const items = readDataArray(body);
  if (items === null) return { ok: false, error: invalidDataError('Project report') };
  return {
    ok: true,
    value: {
      generatedBy: 'Surf',
      lang: 'en',
      items: items.flatMap((raw) => readReportItem(raw) ?? []).sort((a, b) => b.publishedAt - a.publishedAt),
    },
  };
}

/**
 * GET /api/research?q=… — two SDK calls per uncached request: the project is
 * resolved by name first, then its report is read by the resolved id so both
 * parts always describe the same project.
 */
export function createResearchApi(client: () => SurfDataGetter, options: ApiOptions = {}) {
  return createApiRoute<ResearchParams, ResearchData>(
    {
      path: RESEARCH_API_PATH,
      name: 'research',
      requestTag: RESEARCH_REQUEST_TAG,
      params: {
        q: patternParam('q', RESEARCH_QUERY_PATTERN, 'a project name or ticker (1-48 letters, digits, space . _ -)', (q) =>
          q.replace(/\s+/g, ' '),
        ),
      },
      cacheKey: ({ q }) => q.toLowerCase(),
    },
    async ({ q }) => {
      const project = await loadSection(
        () => client().get('/v1/project/detail', { q, fields: DETAIL_FIELDS }),
        parseProjectDetail,
        'Project',
      );
      if (project.status === 'error') return { ok: false, error: project.error };

      const report = await loadSection(
        () => client().get('/v1/project/ai-news', { id: project.value.id, limit: REPORT_LIMIT, lang: 'en' }),
        parseReport,
        'Project report',
      );
      const fatal = sectionsFailure([project, report]);
      if (fatal) return { ok: false, error: fatal };
      return { ok: true, data: { query: q, project: project.value, report } };
    },
    { source: 'Surf project API', ...options },
  );
}
