# AGENTS.md — Surf starter

The smallest Surf app: one page that shows the BTC price over the last 30 days,
read through one server route. Use it as the base for a new idea.

## Layout

| Path | What it is |
| --- | --- |
| `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`, `src/components/starter-price-view.tsx` | The page. Client code; calls `/api/price` only. |
| `src/lib/starter-summary.ts` | Open/high/low, the 24h change and the conclusion sentence, computed from the series. Pure; tested. |
| `src/components/shell/`, `src/components/ui/`, `src/styles/`, `src/fonts/`, `src/lib/ui/` | Shared UI: tokens, components, formatting, see `docs/ui.md`. |
| `src/app/api/price/route.ts` | `GET /api/price`. |
| `src/lib/server/price-service.ts` | Route definition and the parser for the SDK result. |
| `src/lib/server/surf-client.ts` | The only file that imports `@surf-ai/sdk`. |
| `src/lib/starter-types.ts` | `PriceApiResponse` and the request tag, shared by page and server. |
| `src/lib/server/*` (other files) | Shared server layer, see `docs/server-api.md`. |
| `tests/` | Offline tests with fake SDK responses. |

## `GET /api/price`

- Query: only `refresh=0|1`. Browser calls send `x-surf-request: price-ui`.
- Upstream: `marketPrice({ symbol: 'BTC', days: 30 })`, one call per uncached request.
- `data`: `points` (`time` in ms, `price` in USD, ascending, never empty),
  `latestPrice`, `latestTime`, `changePct` over the window (`null` with one point).
- Empty series: `NO_DATA` (502). Anonymous use works within the daily free quota.

## Extending

- Another coin or window: change the `marketPrice` call in `surf-client.ts` and
  the `symbol` / `days` literals in `starter-types.ts`. `days` must be one of
  1, 7, 14, 30, 90, 180, 365.
- Another dataset: add a route as described in `docs/server-api.md` and call
  `createSurfClient({ devkit: SURF_DEVKIT }).get(path, params)` with a path from the SDK's `SURF_DATA_PATHS`.
- Keep the rules in `docs/server-api.md`: key only on the server, no generic
  proxy, no made-up or placeholder values, no remote images or fonts.
- Build new views from the shared components in `docs/ui.md` (Panel, ChartFrame,
  StatePanel…) and colour them with the tokens; change the brand colour with
  `--accent` in `src/styles/tokens.css`.

## Checks

```bash
npm test
npm run typecheck
npm run build
```
