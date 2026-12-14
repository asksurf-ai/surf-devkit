import assert from 'node:assert/strict';
import test from 'node:test';
import { RESEARCH_REQUEST_TAG } from '../src/lib/research-types.ts';
import { DETAIL_FIELDS, REPORT_LIMIT, createResearchApi } from '../src/lib/server/research-service.ts';
import { NOW_S, blockedRequests, cliRequest, envelope, fakeSurf, surfError, testOptions, uiRequest } from './api-test-helpers.ts';

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';

// Synthetic /v1/project/detail and /v1/project/ai-news bodies.
const DETAIL = envelope({
  project_id: PROJECT_ID,
  project_name: 'Example Protocol',
  symbol: 'EXP',
  overview: {
    id: PROJECT_ID,
    name: 'Example Protocol',
    slug: 'example-protocol',
    description: 'A synthetic project used in tests.',
    chains: ['Ethereum', ''],
    tags: ['DeFi'],
    logo_url: 'https://images.example/logo.png',
    website: 'https://example.org/',
    x_handle: 'example',
    x_followers: 1200,
  },
  token_info: {
    name: 'Example',
    symbol: 'EXP',
    price_usd: 1.25,
    market_cap_usd: 0,
    price_change_24h: -2,
    circulating_supply: 0,
    all_time_high: 4,
    all_time_high_date: NOW_S - 86_400,
    image: 'https://images.example/token.png',
  },
  funding: {
    total_raise: 5_000_000,
    rounds: [
      { round_name: 'Seed', amount: 5_000_000, date: '2024-01-02', investors: [{ name: 'A' }, { name: 'B' }] },
      { round_name: 'Strategic' },
      { amount: 1 },
    ],
  },
  tge_status: { current_status: 'post' },
});

const NEWS = envelope([
  {
    id: 'n1',
    signal_type: 'price_analysis',
    title: 'Older item',
    tldr: ['point one', ''],
    sources: ['https://news.example/a', 'javascript:alert(1)', 'not a url'],
    timestamp: NOW_S - 7200,
  },
  { id: 'n2', signal_type: 'funding', title: 'Newer item', timestamp: NOW_S },
  { id: 'n3', title: 'No timestamp' },
]);

test('resolves the project by name, then reads the report by the resolved id', async () => {
  const surf = fakeSurf({ '/v1/project/detail': () => DETAIL, '/v1/project/ai-news': () => NEWS });
  const result = await createResearchApi(surf.client, testOptions()).handle(
    uiRequest('/api/research?q=%20Example%20%20Protocol%20', RESEARCH_REQUEST_TAG),
  );
  assert.deepEqual(surf.calls, [
    { path: '/v1/project/detail', params: { q: 'Example Protocol', fields: DETAIL_FIELDS } },
    { path: '/v1/project/ai-news', params: { id: PROJECT_ID, limit: REPORT_LIMIT, lang: 'en' } },
  ]);
  assert.ok(result.body.ok);
  const { query, project, report } = result.body.data;
  assert.equal(query, 'Example Protocol');
  assert.equal(project.id, PROJECT_ID);
  assert.deepEqual(project.chains, ['Ethereum']);
  assert.equal(project.tgeStatus, 'post');
  assert.equal(project.token?.priceUsd, 1.25);
  assert.equal(project.token?.marketCapUsd, 0, 'a reported 0 is kept');
  assert.equal(project.token?.circulatingSupply, 0);
  assert.equal(project.token?.change7dPct, null, 'an absent value is null');
  assert.equal(project.token?.totalSupply, null);
  assert.equal(project.token?.allTimeHighTime, (NOW_S - 86_400) * 1000);
  assert.deepEqual(project.fundingRounds, [
    { roundName: 'Seed', amountUsd: 5_000_000, valuationUsd: null, date: '2024-01-02', investorCount: 2 },
    { roundName: 'Strategic', amountUsd: null, valuationUsd: null, date: null, investorCount: null },
  ]);
  assert.ok(report.status === 'ok');
  assert.equal(report.value.generatedBy, 'Surf');
  assert.deepEqual(report.value.items.map((i) => i.id), ['n2', 'n1']);
  assert.deepEqual(report.value.items[1]?.sources, [{ url: 'https://news.example/a', host: 'news.example' }]);
  assert.deepEqual(report.value.items[1]?.tldr, ['point one']);
  const text = JSON.stringify(result.body);
  assert.ok(!text.includes('images.example') && !text.includes('example.org'), 'no logos or website links');
});

test('an unknown project is a 404 and the report is not requested', async () => {
  const surf = fakeSurf({
    '/v1/project/detail': () => {
      throw surfError(404, 'NOT_FOUND');
    },
  });
  const result = await createResearchApi(surf.client, testOptions()).handle(cliRequest('/api/research?q=nothing'));
  assert.equal(result.status, 404);
  assert.equal(result.body.error?.code, 'NOT_FOUND');
  assert.equal(surf.calls.length, 1);
});

test('an X follower count of 0 is treated as unknown, a positive count is kept', async () => {
  // Real /v1/project/detail?q=Bitcoin: no x_handle and x_followers 0 (required integer upstream).
  const counts: Array<number | null> = [];
  for (const xFollowers of [0, 1200]) {
    const body = structuredClone(DETAIL) as { data: { overview: Record<string, unknown> } };
    delete body.data.overview.x_handle;
    body.data.overview.x_followers = xFollowers;
    const surf = fakeSurf({ '/v1/project/detail': () => body, '/v1/project/ai-news': () => NEWS });
    const result = await createResearchApi(surf.client, testOptions()).handle(cliRequest('/api/research?q=Example'));
    assert.ok(result.body.ok);
    counts.push(result.body.data.project.xFollowers);
  }
  assert.deepEqual(counts, [null, 1200]);
});

test('a detail body without a project id is INVALID_DATA', async () => {
  const surf = fakeSurf({ '/v1/project/detail': () => envelope({ overview: { name: 'No id' } }) });
  const result = await createResearchApi(surf.client, testOptions()).handle(cliRequest('/api/research?q=x'));
  assert.equal(result.body.error?.code, 'INVALID_DATA');
  assert.equal(surf.calls.length, 1);
});

test('a failed report keeps the project; an empty report is an empty list', async () => {
  const failing = fakeSurf({
    '/v1/project/detail': () => DETAIL,
    '/v1/project/ai-news': () => {
      throw surfError(503);
    },
  });
  const degraded = await createResearchApi(failing.client, testOptions()).handle(cliRequest('/api/research?q=exp'));
  assert.equal(degraded.status, 200);
  assert.ok(degraded.body.ok);
  assert.equal(degraded.body.data.report.error?.code, 'UPSTREAM_UNAVAILABLE');

  const empty = fakeSurf({ '/v1/project/detail': () => DETAIL, '/v1/project/ai-news': () => envelope(null) });
  const none = await createResearchApi(empty.client, testOptions()).handle(cliRequest('/api/research?q=exp'));
  assert.ok(none.body.ok && none.body.data.report.status === 'ok');
  assert.deepEqual(none.body.data.report.value.items, []);

  const quota = fakeSurf({
    '/v1/project/detail': () => DETAIL,
    '/v1/project/ai-news': () => {
      throw surfError(402, 'FREE_QUOTA_EXHAUSTED');
    },
  });
  const stopped = await createResearchApi(quota.client, testOptions()).handle(cliRequest('/api/research?q=exp'));
  assert.equal(stopped.status, 402, 'quota errors stop the whole response');
});

test('query is validated and cached case-insensitively', async () => {
  const surf = fakeSurf({ '/v1/project/detail': () => DETAIL, '/v1/project/ai-news': () => NEWS });
  const api = createResearchApi(surf.client, testOptions());
  for (const query of ['/api/research', '/api/research?q=', '/api/research?q=a/b', '/api/research?q=%3Cscript%3E', `/api/research?q=${'a'.repeat(49)}`, '/api/research?q=aave&id=x']) {
    assert.equal((await api.handle(cliRequest(query))).status, 400, query);
  }
  for (const request of Object.values(blockedRequests('/api/research?q=aave', RESEARCH_REQUEST_TAG))) {
    assert.equal((await api.handle(request)).status, 403);
  }
  assert.equal(surf.calls.length, 0);
  await api.handle(cliRequest('/api/research?q=Aave'));
  await api.handle(cliRequest('/api/research?q=aave'));
  assert.equal(surf.calls.length, 2, 'one detail + one report call for both spellings');
});
