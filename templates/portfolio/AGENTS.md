# AGENTS.md — Surf wallet portfolio

Holdings and 24-hour value change for one EVM wallet address the user types in.

## Layout

| Path | What it is |
| --- | --- |
| `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`, `src/components/` | The page: address row, figures + 24h curve, allocation bars, holdings table. Built on the shared UI in `docs/ui.md`. |
| `src/lib/portfolio-summary.ts` | Allocation bars, the sentence under the net worth, sample spacing (pure, tested). |
| `src/lib/portfolio-ui.ts` | Headline/as-of rules, balance and chain formatting, client errors. |
| `src/app/api/portfolio/route.ts`, `src/lib/server/portfolio-service.ts` | `GET /api/portfolio`. |
| `src/lib/portfolio-types.ts` | `PortfolioApiResponse`, `EVM_ADDRESS_PATTERN`, request tag. |
| `src/lib/server/surf-client.ts` | The only file that imports `@surf-ai/sdk`. |
| `src/lib/server/*` (other files) | Shared server layer, see `docs/server-api.md`. |
| `tests/` | Offline tests with fake SDK responses. |

## Needs an API key

The Surf wallet endpoints reject anonymous requests. Set `SURF_API_KEY` in
`.env.local` or log in with the Surf CLI. With `SURF_AUTH_MODE=anonymous` the
route answers `UNAUTHORIZED` (401) without calling the API or serving data cached
under a key; with no credential at all the API answers 401 and the route passes that on. Wallet calls are billed
per request on the key.

## `GET /api/portfolio?address=0x…[&rows=all]`

- `address` required: `0x` plus 40 hex digits (`EVM_ADDRESS_PATTERN`). It is
  lower-cased; ENS names and Solana addresses are refused with 400.
  Browser calls send `x-surf-request: portfolio-ui`. Cached 60 seconds per address.
- `rows=all` ("Show all" in the UI) lifts the token row limit from 50 to 5,000
  (`MAX_TOKENS_ALL`). The cache is keyed by address only and keeps up to 5,000
  rows, so it costs no second upstream call; each response is cut to the
  requested limit (`limitTokens`).
- Upstream, two calls in parallel:
  - `/v1/wallet/detail` with `fields=balance,tokens,labels` → `data.holdings`
  - `/v1/wallet/net-worth` → `data.netWorth`
- `/v1/wallet/detail` uses a 90-second client timeout (`WALLET_DETAIL_TIMEOUT_MS`):
  it takes up to about a minute for wallets with thousands of tokens. Keep the
  loading state up for that long. `/v1/wallet/net-worth` answers in seconds and
  keeps the SDK's 15-second default.
- `holdings` (an `ApiSection`). The upstream reports a failed part in
  `data.errors[].field` under its response key (`evm_balance`, `active_chains`,
  `evm_tokens`) and omits empty lists, so the service tells the two apart:
  - `totalUsd`: total EVM value in USD; `null` if the balance part failed.
  - `chains`: chains with a positive value, largest first, at most 20; `null` if
    the chain breakdown failed, `[]` if the wallet has nothing.
  - `tokens`: largest USD value first, at most 50 (5,000 with `rows=all`);
    `tokensOmitted` counts the rest and `tokensOmittedUsd` sums their value;
    `null` if the token list failed, `[]` if there are none. `balance` is a decimal
    string already adjusted for decimals. Surf filters unverified (often spam)
    tokens out upstream, so rows are normally `isVerified: true`; the table
    tags a row "unverified" only if one comes through.
  - `labels`: entity name/type and labels, or `null` (label lookups fail silently upstream).
  - If balance, chains and tokens all failed, `holdings` is an error, never an empty wallet.
  - **Show `null` as "could not load", never as an empty wallet or $0.**
- `netWorth` (an `ApiSection`): every value sample the API returned (up to 288,
  ascending; the spacing is set upstream, so plot by `time`). `endUsd` /
  `latestTime` are the newest sample. `startUsd` / `baselineTime` are the sample
  closest to 24 hours before it, accepted only within 30 minutes of that mark;
  with a shorter history they are `null` and so are `changeUsd` and `changePct`.
  `changePct` is also `null` when the baseline value is 0.
- `holdings.totalUsd` and `netWorth.endUsd` are different snapshots: the detail
  total has no timestamp, and the two can differ by a few percent (either one may
  be the older). Never put the detail total next to the history's change: the
  card's headline is `endUsd` "as of `latestTime`" (`pickNetWorthHeadline`), so
  headline, 24h change and curve end agree, and the detail total is a labelled
  second line. While a sample is inspected, the value and its "as of" time both
  follow that sample (`heroReading`).
- Number formats come from the shared `src/lib/ui/format.ts`: prices below
  $0.001 fold their zeros into a subscript (`$0.0₅1547`); balances use
  `formatBalance` (shared `formatCompact`, `30.00B`; from 1,000T `2.87e34`).
  The SDK has no per-token 24h change, so the table has no 24h column.
- One symbol can belong to several tokens (two `VITALIK`s): rows are keyed by
  chain + contract, and every row shows the token name.
- **This is not profit and loss.** Deposits, withdrawals and transfers move the
  value as much as prices do, and the SDK has no cost-basis data. Label it as
  "24h value change".
- The page should not ship a sample address; start from an empty input.

## Extending

- Transaction history (`/v1/wallet/history`) and DeFi positions
  (`/v1/wallet/protocols`) are key-only like the two endpoints above; token
  transfers (`/v1/wallet/transfers`) also accept anonymous requests. Add any of
  them as fixed routes keyed by the validated address.
- NFTs (`fields=nft`) come with remote image URLs; render names only.
- Keep the rules in `docs/server-api.md`. Never log or persist the addresses
  users look up unless the user asks for it.

## Checks

```bash
npm test
npm run typecheck
npm run build
```
