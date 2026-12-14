import assert from 'node:assert/strict';
import test from 'node:test';
import type { PortfolioHoldings, TokenHolding } from '../src/lib/portfolio-types.ts';
import { MAX_TOKENS, MAX_TOKENS_ALL, limitTokens } from '../src/lib/server/portfolio-service.ts';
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
  assert.equal(portfolioConclusion(holdings(twins)), 'VITALIK · The ETH Bull is the largest of 2 tokens at 75%.');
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

test('"N more" and the small positions read the same before and after "Show all", $0 rows included', () => {
  // 52 tokens with a value and 6 worth $0: past the 50-row cut are 2 valued rows and the 6 zero rows.
  const valuedRows = Array.from({ length: 52 }, (_, i) => token(`V${i}`, 100 - i));
  const zeroRows = Array.from({ length: 6 }, (_, i) => token(`Z${i}`, 0));
  const all = holdings([...valuedRows, ...zeroRows]);
  const capped = limitTokens(all, MAX_TOKENS);
  const shown = limitTokens(all, MAX_TOKENS_ALL);
  assert.equal(capped.tokens?.length, 50);
  assert.equal(capped.tokensOmitted, 8);

  const restLabel = (h: PortfolioHoldings) => tokenAllocation(h)?.find((b) => b.rest)?.label;
  assert.equal(restLabel(capped), '51 more');
  assert.equal(restLabel(shown), '51 more');
  // V50 + V51 = 50 + 49.
  const expected = '7 tokens hold 18% of the token value, the largest (V0) 3%; another 8 small positions total $99.00.';
  assert.equal(portfolioConclusion(capped), expected);
  assert.equal(portfolioConclusion(shown), expected);
});

test('a shared symbol is told apart by name, or by chain when the names match or are missing', () => {
  const ethMain = token('ETH', 300, { name: 'ETH', chain: 'ethereum', tokenAddress: `0x${'e'.repeat(40)}` });
  const ethBase = token('ETH', 200, { name: 'ETH', chain: 'base', tokenAddress: `0x${'b'.repeat(40)}` });
  const noName = token('VITALIK', 100, { name: null, chain: 'bsc' });
  const named = token('VITALIK', 50, { name: 'The ETH Bull', tokenAddress: `0x${'f'.repeat(40)}` });
  const bars = tokenAllocation(holdings([ethMain, ethBase, noName, named]));
  assert.deepEqual(
    bars?.map((b) => [b.label, b.detail]),
    [
      ['ETH', 'Ethereum'],
      ['ETH', 'Base'],
      ['VITALIK', 'BSC'],
      ['VITALIK', 'The ETH Bull'],
    ],
  );
  assert.equal(
    portfolioConclusion(holdings([ethMain, ethBase])),
    'ETH · Ethereum is the largest of 2 tokens at 60%.',
  );
});

test('only the drawn bars count as sharing a symbol, so the top bars read the same after "Show all"', () => {
  // The second ETH is 9th: not drawn among the top 7, so the first ETH needs no detail.
  const rows = [token('ETH', 900, { chain: 'ethereum' }), ...Array.from({ length: 7 }, (_, i) => token(`T${i}`, 50 - i)), token('ETH', 1, { chain: 'base', tokenAddress: `0x${'b'.repeat(40)}` })];
  const bars = tokenAllocation(holdings(rows));
  assert.equal(bars?.[0]?.detail, null);
  assert.match(portfolioConclusion(holdings(rows)) ?? '', /the largest \(ETH\) /);
});

test('sentence amounts and percentages at the edges', () => {
  const seven = Array.from({ length: 7 }, (_, i) => token(`T${i}`, 100));
  // Omitted rows worth nothing: no "small positions" clause at all.
  assert.equal(
    portfolioConclusion(holdings([...seven, token('X', 1)], 3, 0)),
    '7 tokens hold over 99% of the token value, the largest (T0) 14%.',
  );
  // Dust: never "$0.00".
  assert.equal(
    portfolioConclusion(holdings(seven, 2, 0.003)),
    '7 tokens hold over 99% of the token value, the largest (T0) 14%; another 2 small positions total under $0.01.',
  );
  // Top tokens a sliver of the whole: "under 1%", never "0%".
  assert.equal(
    portfolioConclusion(holdings(Array.from({ length: 7 }, (_, i) => token(`T${i}`, 1)), 5000, 10_000)),
    '7 tokens hold under 1% of the token value, the largest (T0) under 1%; another 5,000 small positions total $10,000.',
  );
});
