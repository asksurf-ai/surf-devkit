import assert from 'node:assert/strict';
import test from 'node:test';
import type { PortfolioHoldings, TokenHolding } from '../src/lib/portfolio-types.ts';
import {
  chainAllocation,
  formatSpacing,
  portfolioConclusion,
  sampleSpacingMs,
  tokenAllocation,
} from '../src/lib/portfolio-summary.ts';

function token(symbol: string, usdValue: number, extra: Partial<TokenHolding> = {}): TokenHolding {
  return {
    chain: 'ethereum',
    symbol,
    name: `${symbol} Token`,
    tokenAddress: `0x${symbol.toLowerCase().padEnd(40, '0')}`,
    balance: '1',
    priceUsd: usdValue,
    usdValue,
    isVerified: true,
    ...extra,
  };
}

function holdings(tokens: TokenHolding[] | null, omitted = 0, omittedUsd = 0): PortfolioHoldings {
  return { totalUsd: null, chains: [], tokens, tokensOmitted: omitted, tokensOmittedUsd: omittedUsd, labels: null };
}

// Ten listed tokens worth 900 in total and 100 more in omitted rows: 1,000 overall.
const TEN = [190, 160, 100, 90, 80, 70, 60, 60, 50, 40].map((v, i) => token(`T${i}`, v));

test('token shares are of all token value, omitted rows included, with the rest folded last', () => {
  const bars = tokenAllocation(holdings(TEN, 25, 100));
  assert.ok(bars);
  assert.deepEqual(
    bars.map((b) => [b.label, Number(b.sharePct.toFixed(6)), b.rest]),
    [
      ['T0', 19, false],
      ['T1', 16, false],
      ['T2', 10, false],
      ['T3', 9, false],
      ['T4', 8, false],
      ['T5', 7, false],
      ['T6', 6, false],
      // 3 listed beyond the top 7 (150) + 25 omitted (100).
      ['28 more', 25, true],
    ],
  );
  assert.ok(Math.abs(bars.reduce((sum, b) => sum + b.sharePct, 0) - 100) < 1e-9);
});

test('the same symbol on two tokens stays two bars, each named', () => {
  const twins = [
    token('VITALIK', 300, { name: 'The ETH Bull', tokenAddress: `0x${'a'.repeat(40)}` }),
    token('VITALIK', 200, { name: 'THE OG BULL', tokenAddress: `0x${'b'.repeat(40)}` }),
    token('MEH', 500),
  ];
  const bars = tokenAllocation(holdings(twins));
  assert.deepEqual(
    bars?.map((b) => [b.label, b.detail]),
    [
      ['MEH', null],
      ['VITALIK', 'The ETH Bull'],
      ['VITALIK', 'THE OG BULL'],
    ],
  );
});

test('no token bars when the list failed or holds no value', () => {
  assert.equal(tokenAllocation(holdings(null)), null);
  assert.equal(tokenAllocation(holdings([token('ZERO', 0)])), null);
});

test('chains: largest first, the rest in one bar', () => {
  const chains = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((chain, i) => ({ chain, usdValue: 80 - i * 10 }));
  const bars = chainAllocation(chains);
  assert.ok(bars);
  assert.deepEqual(bars.at(-1), { key: 'rest', label: '2 more', detail: null, usdValue: 30, sharePct: (30 / 360) * 100, rest: true });
  assert.equal(bars[0]?.label, 'A');
  assert.equal(chainAllocation(null), null);
  assert.equal(chainAllocation([]), null);
});

test('the sentence names the top tokens’ share, the largest token and the small positions', () => {
  assert.equal(
    portfolioConclusion(holdings(TEN, 25, 100)),
    // Top 7 = 190+160+100+90+80+70+60 = 750 of 1,000.
    '7 tokens hold 75% of the token value, the largest (T0) 19%; another 25 small positions total $100.',
  );
});

test('small positions are the rows past the 50-row limit, also after "Show all" listed them', () => {
  // 60 tokens: 50 worth 10 each, 10 worth 0.5 each. Listed all (rows=all) or 50 + 10 omitted.
  const big = Array.from({ length: 50 }, (_, i) => token(`B${i}`, 10));
  const small = Array.from({ length: 10 }, (_, i) => token(`S${i}`, 0.5));
  const expected = '7 tokens hold 14% of the token value, the largest (B0) 2%; another 10 small positions total $5.00.';
  assert.equal(portfolioConclusion(holdings([...big, ...small])), expected);
  assert.equal(portfolioConclusion(holdings(big, 10, 5)), expected);
});

test('a short wallet gets a sentence without a remainder; a shared symbol is named', () => {
  assert.equal(portfolioConclusion(holdings([token('ETH', 30), token('USDC', 10)])), 'ETH is the largest of 2 tokens at 75%.');
  assert.equal(portfolioConclusion(holdings([token('ETH', 30)])), 'All of the token value is in ETH.');
  const twins = [token('VITALIK', 3, { name: 'The ETH Bull' }), token('VITALIK', 1, { name: 'B', tokenAddress: `0x${'b'.repeat(40)}` })];
  assert.equal(portfolioConclusion(holdings(twins)), 'VITALIK (The ETH Bull) is the largest of 2 tokens at 75%.');
});

test('no sentence when the token list failed or is empty', () => {
  assert.equal(portfolioConclusion(holdings(null, 0, 0)), null);
  assert.equal(portfolioConclusion(holdings([])), null);
});

test('sample spacing is the median gap, so one missing sample does not change it', () => {
  const at = (minutes: number[]) => minutes.map((m) => ({ time: m * 60_000, usdValue: 1 }));
  assert.equal(sampleSpacingMs(at([0, 5, 10, 20, 25])), 5 * 60_000);
  assert.equal(sampleSpacingMs(at([0])), null);
  assert.equal(formatSpacing(5 * 60_000), '5 min');
  assert.equal(formatSpacing(3_600_000), '1 h');
  assert.equal(formatSpacing(30_000), '30 s');
});
