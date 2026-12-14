# AGENTS.md — Surf token screener

Multi-metric screener over the top 100 tokens by market cap: filter, sort, and
a heatmap of the same rows. The server loads the rows; all filtering and
sorting happens in the browser.

## Layout

| Path | What it is |
| --- | --- |
| `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`, `src/components/` | The page, collapsible top-24 heatmap, filter/sort/column toolbar, and sticky DataTable built on the shared UI (`docs/ui.md`). |
| `src/components/shell/`, `src/components/ui/`, `src/styles/`, `src/fonts/`, `src/lib/ui/` | Shared UI: tokens, components, formatting, see `docs/ui.md`. |
| `src/lib/screener-summary.ts`, `src/lib/screener-ui.ts` | Breadth conclusion sentence, column visibility, 3-tier heatmap colors, filtering and sorting. Pure; tested. |
| `src/app/api/screener/route.ts`, `src/lib/server/screener-service.ts` | `GET /api/screener`. |
| `src/lib/screener-types.ts` | `ScreenerApiResponse`, `ScreenerRow`, `SCREENER_CATEGORIES`, request tag. |
| `src/lib/server/surf-client.ts` | The only file that imports `@surf-ai/sdk`. |
| `src/lib/server/*` (other files) | Shared server layer, see `docs/server-api.md`. |
| `tests/` | Offline tests with fake SDK responses. |

## `GET /api/screener[?category=…]`

- Query: optional `category` (one of `SCREENER_CATEGORIES`: `MEME`, `AI`, `AI_AGENTS`,
  `L1`, `L2`, `DEFI`, `GAMING`, `STABLECOIN`, `RWA`, `DEPIN`, `SOL_ECO`, `BASE_ECO`,
  `LST`), plus `refresh=0|1`. Browser calls send `x-surf-request: screener-ui`.
- Upstream: `/v1/market/ranking` with `sort_by=market_cap`, `order=desc`,
  `limit=100`, `offset=0` and the category; one call per uncached request.
- `data.rows`, ascending by `rank` (position in that market-cap list):
  `priceUsd`, `marketCapUsd`, `high24hUsd`, `low24hUsd` (USD, all positive),
  `change24hPct` (percent: `-2.5` means −2.5 %), and nullable `volume24hUsd`,
  `fdvUsd`, `circulatingSupply`, `maxSupply`, `projectId`.
- The upstream reports a missing price, market cap or 24h range as `0`, so such
  rows are dropped and counted in `droppedInvalidRows`. A `0` 24h volume is
  real for tokens that barely trade (tokenized funds such as BUIDL rank in the
  top 100 with it), so those rows stay and `volume24hUsd` is `null`. A `0` 24h
  change is kept; the upstream cannot tell it apart from "unknown".
- No 7-day or 30-day change exists in this endpoint. Do not show one.
- Token logos are not returned (they are remote images). Use initials.
- An empty `rows` list (possible for small categories) is a normal empty state.

## Extending

- Derived metrics (volume / market cap, distance from 24h high, FDV / market cap)
  are fine to compute on the client from the returned fields; skip rows where an
  input is `null`.
- Server-side sorting by `change_24h` or `volume_24h` exists upstream but ranks a
  different universe (`change_24h` sorts the top 250 by market cap). If you add
  it, make it an enum parameter and say in the UI which list is shown.
- Per-token detail: add a route for `/v1/project/detail` keyed by `projectId`
  (see `docs/server-api.md`), not a pass-through of arbitrary ids or paths.

## Checks

```bash
npm test
npm run typecheck
npm run build
```
