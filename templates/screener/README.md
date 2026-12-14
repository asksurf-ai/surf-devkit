# Surf Token Screener

A Next.js 16 (App Router) screener on `@surf-ai/sdk`: the top 100 tokens by market
cap, optionally limited to one category, with filters, sorting and a heatmap that
run in the browser.

## Features

- `GET /api/screener[?category=DEFI]`: one SDK call (`/v1/market/ranking`, 100 rows), cached for 60 seconds per category
- Filtering, sorting and the heatmap work on the loaded rows without more API calls
- Rows with missing prices or market caps are left out (and counted), never shown as `0`
- The API key, if any, stays on the server; loopback-only server with `Host`, `Origin` and Fetch Metadata checks
- No remote logos, fonts or scripts; no automatic retries

## Prerequisites

- Node.js 22.18+ (or 24)
- `@surf-ai/sdk` vendored at `./vendor/sdk` (the Surf Dev Kit scaffold copies it)

## Configuration

Works without a key on the anonymous daily free quota. To use an API key, create
`.env.local` (gitignored) with `SURF_API_KEY=your_api_key`, or set
`SURF_AUTH_MODE=anonymous` to skip local credentials. Do not set both.

## Scripts

```bash
npm ci --ignore-scripts
npm run dev       # http://127.0.0.1:3000
npm run build
npm run start     # http://127.0.0.1:3000
npm run typecheck
npm test
```

See `AGENTS.md` for the data contract and `docs/server-api.md` for the server layer.
Commit `vendor/sdk` and `package-lock.json`; never commit `.env*`, `.next/` or `node_modules/`.
