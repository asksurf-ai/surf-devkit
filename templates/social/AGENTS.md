# AGENTS.md — Surf social pulse

What the market is paying attention to: trending projects from Surf's signal
scores, the top crypto KOLs, and the Bitcoin Fear & Greed Index.

## Layout

| Path | What it is |
| --- | --- |
| `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`, `src/components/` | The page: Fear & Greed panel (`social-sentiment.tsx`), trending and KOL tables (`social-boards.tsx`, side by side; tabs on phones). Built on the shared UI in `docs/ui.md`. |
| `src/lib/social-summary.ts` | The sentence next to the index ("7, extreme fear, between 4 and 20 over 30 days."), tooltip text and bar lengths; pure, tested in `tests/social-summary.test.ts`. |
| `src/app/api/social/route.ts`, `src/lib/server/social-service.ts` | `GET /api/social`. |
| `src/lib/social-types.ts` | `SocialApiResponse`, `SOCIAL_RANGES`, request tag. |
| `src/lib/server/surf-client.ts` | The only file that imports `@surf-ai/sdk`. |
| `src/lib/server/*` (other files) | Shared server layer, see `docs/server-api.md`. |
| `tests/` | Offline tests with fake SDK responses. |

## `GET /api/social?range=24h|7d`

- `range` required. Browser calls send `x-surf-request: social-ui`. Cached 60
  seconds per range. Three SDK calls in parallel per uncached request; each
  result is its own `ApiSection`, so one failing part leaves the others visible.
- `data.trending` — `/v1/heatscore/projects`, `time_range=<range>`, 20 rows,
  in the API's rank order. The SDK has **no narrative or sector ranking**; this
  list of trending projects is the closest signal, so do not call it "narratives"
  without saying it is project-level. Fields: `heatScore` (the API's display
  score), `driver`, `state`, `summary` (Surf-generated English text),
  `priceUsd`, `priceChange24hPct` / `priceChange7dPct` (percent), `dimensions`
  (`social`, `flow`, `movement`, `derivative`), `updatedAt` (ms). All nullable;
  each row has a `name` or a `symbol`.
- `data.kols` — `/v1/smart-money/kol/ranking`, composite board (trading skill
  plus influence), 20 rows, ascending `rank`. Not affected by `range`.
  `handle` is an X handle without `@`, or `fomo:<handle>` for traders known only from
  FOMO. `pnl90dUsd` is rounded to 2 significant figures upstream. `risks` lists
  upstream risk flags; show them next to the row. Avatars are not returned.
- `data.sentiment` — `/v1/market/fear-greed` from 30 days ago. `latest` has
  `value` (integer 0–100), `classification` (`Extreme Fear` … `Extreme Greed`),
  `btcPriceUsd`; `history` is ascending, one point per day.
  No points → `NO_DATA` for this section. Not affected by `range`.

## Extending

- Per-project attention over time: `/v1/social/mindshare` (one project at a time).
- KOL detail and holdings: `/v1/smart-money/kol/detail`, `/v1/smart-money/kol/holdings`,
  keyed by a validated handle from the ranking, never by a free-form string.
- Other boards: `type=smart` or `type=bigv` on the KOL ranking — add as an enum parameter.
- Keep the rules in `docs/server-api.md`.

## Checks

```bash
npm test
npm run typecheck
npm run build
```
