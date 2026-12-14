import assert from 'node:assert/strict';
import test from 'node:test';
import type { ResearchProject, TokenFundamentals } from '../src/lib/research-types.ts';
import { circulatingPercent, footprintRows, researchConclusion } from '../src/lib/research-summary.ts';

const ATH_TIME = Date.UTC(2025, 9, 6, 12);

function token(overrides: Partial<TokenFundamentals>): TokenFundamentals {
  return {
    priceUsd: null,
    marketCapUsd: null,
    fdvUsd: null,
    volume24hUsd: null,
    change24hPct: null,
    change7dPct: null,
    change30dPct: null,
    circulatingSupply: null,
    totalSupply: null,
    allTimeHighUsd: null,
    allTimeHighTime: null,
    allTimeLowUsd: null,
    allTimeLowTime: null,
    ...overrides,
  };
}

function project(overrides: Partial<ResearchProject>): ResearchProject {
  return {
    id: 'p1',
    name: 'Example',
    slug: null,
    symbol: 'EXP',
    description: null,
    chains: [],
    tags: [],
    exchanges: [],
    xHandle: null,
    xFollowers: null,
    tgeStatus: null,
    token: null,
    totalRaiseUsd: null,
    fundingRounds: [],
    ...overrides,
  };
}

test('the conclusion measures the distance below the all-time high from the high, and the circulating share of total', () => {
  // 87,000 is 31% below a 126,000 high (measured from the high, not from the price: that would be 44.8%).
  // 19.9M of 21M is 94.8%.
  const t = token({ priceUsd: 87_000, allTimeHighUsd: 126_000, allTimeHighTime: ATH_TIME, circulatingSupply: 19_900_000, totalSupply: 21_000_000 });
  assert.equal(
    researchConclusion(t),
    '31.0% below its all-time high of $126,000.00 (Oct 6, 2025); 94.8% of the total supply circulates.',
  );
  assert.equal(circulatingPercent(t), (19_900_000 / 21_000_000) * 100);
});

test('each half of the conclusion appears only with the numbers it needs', () => {
  assert.equal(
    researchConclusion(token({ priceUsd: 0.5, allTimeHighUsd: 2 })),
    '75.0% below its all-time high of $2.00.',
  );
  assert.equal(
    researchConclusion(token({ circulatingSupply: 250, totalSupply: 1000 })),
    '25.0% of the total supply circulates.',
  );
  // Price at or above a lagging recorded high.
  assert.equal(researchConclusion(token({ priceUsd: 2.01, allTimeHighUsd: 2 })), 'At its all-time high of $2.00.');
  // A zero or non-finite price or high is no basis for a distance.
  assert.equal(researchConclusion(token({ priceUsd: 0, allTimeHighUsd: 2 })), null);
  assert.equal(researchConclusion(token({ priceUsd: 1, allTimeHighUsd: 0 })), null);
  assert.equal(researchConclusion(token({ priceUsd: Number.POSITIVE_INFINITY, allTimeHighUsd: 2 })), null);
  assert.equal(researchConclusion(token({ circulatingSupply: Number.POSITIVE_INFINITY, totalSupply: Number.POSITIVE_INFINITY })), null);
  // Nothing to compute: no sentence at all.
  assert.equal(researchConclusion(token({ priceUsd: 1 })), null);
  assert.equal(researchConclusion(null), null);
});

test('zero or inconsistent supplies give no circulating share', () => {
  // Upstream reports 0 when it has no supply figure.
  assert.equal(researchConclusion(token({ circulatingSupply: 0, totalSupply: 1000 })), null);
  assert.equal(researchConclusion(token({ circulatingSupply: 1000, totalSupply: 0 })), null);
  assert.equal(researchConclusion(token({ circulatingSupply: 1200, totalSupply: 1000 })), null);
  assert.equal(circulatingPercent(token({ circulatingSupply: 1200, totalSupply: 1000 })), null);
  assert.equal(
    researchConclusion(token({ circulatingSupply: 1000, totalSupply: 1000 })),
    'All of the total supply circulates.',
  );
});

test('footprint rows leave out what is unknown instead of printing a dash', () => {
  assert.deepEqual(footprintRows(project({})), []);
  // An unknown follower count (the service maps the API's 0 to null) is not "0 followers".
  assert.deepEqual(
    footprintRows(project({ xHandle: 'example', xFollowers: null })).map((r) => [r.key, r.value, r.detail]),
    [['x', '@example', undefined]],
  );
});

test('chains are labelled as token contracts, with a hint that wrapped tokens count', () => {
  const rows = footprintRows(
    project({
      chains: ['Solana'],
      exchanges: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      xFollowers: 1_250_000,
      totalRaiseUsd: 5_000_000,
      tgeStatus: 'post',
      fundingRounds: [{ roundName: 'Seed', amountUsd: 5_000_000, valuationUsd: null, date: null, investorCount: 2 }],
    }),
  );
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.deepEqual(Object.keys(byKey), ['raised', 'tge', 'x', 'chains', 'exchanges']);
  assert.equal(byKey.chains?.label, 'Token Contracts On');
  assert.match(byKey.chains?.hint ?? '', /wrapped/);
  assert.equal(byKey.x?.value, '1.25M followers');
  assert.equal(byKey.exchanges?.value, 'A, B, C, D, E, F +2 more');
  assert.equal(byKey.raised?.value, '$5.00M');
  assert.equal(byKey.raised?.detail, '1 round listed');
  assert.equal(byKey.tge?.value, 'Done');
});
