# Surf Social Pulse

A Next.js 16 (App Router) dashboard on `@surf-ai/sdk`: trending crypto projects by
Surf signal score, the top KOLs on Surf's composite board, and the Bitcoin Fear &
Greed Index.

## Features

- `GET /api/social?range=24h|7d`: three SDK calls in parallel, cached for 60 seconds per range
- Each part (trending, KOLs, sentiment) loads and fails on its own
- Surf-generated summaries are shown as such; nothing is generated locally
- The API key, if any, stays on the server; loopback-only server with `Host`, `Origin` and Fetch Metadata checks
- No avatars, logos, remote fonts or scripts; no automatic retries

## Prerequisites

- Node.js 22.18+ (or 24)
- `@surf-ai/sdk` vendored at `./vendor/sdk` (the Surf Dev Kit scaffold copies it)

## Configuration

Works without a key on the anonymous daily free quota, but each uncached load makes
three API calls, so an API key is recommended. Create `.env.local` (gitignored) with
`SURF_API_KEY=your_api_key`, or set `SURF_AUTH_MODE=anonymous` to skip local
credentials. Do not set both.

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
