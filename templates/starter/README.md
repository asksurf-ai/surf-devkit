# Surf Starter

The smallest Next.js 16 (App Router) app on `@surf-ai/sdk`: one page with the
BTC price over the last 30 days, read through one server route.

## Features

- `GET /api/price`: one SDK call (`marketPrice`, BTC, 30 days), cached in memory for 60 seconds
- The API key, if any, stays on the server; the page only talks to `/api/price`
- Loopback-only server with `Host`, `Origin` and Fetch Metadata checks
- No placeholder prices, no remote fonts or images, no automatic retries
- Dark and light themes (follows the system; the top-bar button switches), fonts
  shipped with the app, and a one-line summary computed from the data

## Prerequisites

- Node.js 22.18+ (or 24)
- `@surf-ai/sdk` vendored at `./vendor/sdk` (the Surf Dev Kit scaffold copies it)

## Configuration

Works without a key on the anonymous daily free quota. To use an API key, create
`.env.local` (gitignored):

```bash
SURF_API_KEY=your_api_key
# or force anonymous access:
# SURF_AUTH_MODE=anonymous
```

`SURF_AUTH_MODE` must be lowercase `auto` (default) or `anonymous`. Do not set
`SURF_API_KEY` (even empty) together with `SURF_AUTH_MODE=anonymous`.

## Scripts

```bash
npm ci --ignore-scripts
npm run dev       # http://127.0.0.1:3000
npm run build
npm run start     # http://127.0.0.1:3000
npm run typecheck
npm test
```

## Building on it

`AGENTS.md` describes the files and how to extend them; `docs/ui.md` covers the
shared components and tokens; `docs/server-api.md`
explains the shared server layer and how to add a route.

Commit `vendor/sdk` and `package-lock.json`; never commit `.env*`, `.next/` or `node_modules/`.
