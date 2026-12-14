# AGENTS.md — Surf wallet portfolio

Holdings and 24-hour value change for one EVM wallet address the user types in.

## Layout

| Path | What it is |
| --- | --- |
| `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`, `src/components/` | The page: address input, holdings, value chart. |
| `src/app/api/portfolio/route.ts`, `src/lib/server/portfolio-service.ts` | `GET /api/portfolio`. |
| `src/lib/portfolio-types.ts` | `PortfolioApiResponse`, `EVM_ADDRESS_PATTERN`, request tag. |
| `src/lib/server/surf-client.ts` | The only file that imports `@surf-ai/sdk`. |
| `src/lib/server/*` (other files) | Shared server layer, see `docs/server-api.md`. |
| `tests/` | Offline tests with fake SDK responses. |

## Needs an API key

The Surf wallet endpoints reject anonymous requests. Set `SURF_API_KEY` in
`.env.local` or log in with the Surf CLI. With `SURF_AUTH_MODE=anonymous` the
route answers `UNAUTHORIZED` (401) without calling the API; with no credential
at all the API answers 401 and the route passes that on. Wallet calls are billed
per request on the key.

## `GET /api/portfolio?address=0x…`

- `address` required: `0x` plus 40 hex digits (`EVM_ADDRESS_PATTERN`). It is
  lower-cased; ENS names and Solana addresses are refused with 400.
  Browser calls send `x-surf-request: portfolio-ui`. Cached 60 seconds per address.
- Upstream, two calls in parallel:
  - `/v1/wallet/detail` with `fields=balance,tokens,labels` → `data.holdings`
  - `/v1/wallet/net-worth` → `data.netWorth`
- `holdings` (an `ApiSection`):
  - `totalUsd`: total EVM value in USD, `null` if the balance part failed.
  - `chains`: chains with a positive value, largest first, at most 20.
  - `tokens`: largest USD value first, at most 50; `tokensOmitted` counts the rest.
    `balance` is a decimal string already adjusted for decimals. `isVerified: false`
    marks tokens the upstream does not verify (often spam airdrops): show the flag,
    or filter them, but do not drop them silently from totals you display.
  - `labels`: entity name/type and labels, or `null`.
  - `partialFieldErrors`: which of `balance`, `tokens`, `labels` failed upstream.
- `netWorth` (an `ApiSection`): about 288 points, 5 minutes apart, covering the
  last 24 hours (the only window the API offers). `changeUsd` / `changePct` compare
  the first and last point.
- **This is not profit and loss.** Deposits, withdrawals and transfers move the
  value as much as prices do, and the SDK has no cost-basis data. Label it as
  "24h value change".
- The page should not ship a sample address; start from an empty input.

## Extending

- Transaction history (`/v1/wallet/history`), transfers (`/v1/wallet/transfers`)
  and DeFi positions (`/v1/wallet/protocols`) exist in the SDK and are also
  key-only. Add them as fixed routes keyed by the validated address.
- NFTs (`fields=nft`) come with remote image URLs; render names only.
- Keep the rules in `docs/server-api.md`. Never log or persist the addresses
  users look up unless the user asks for it.

## Checks

```bash
npm test
npm run typecheck
npm run build
```
