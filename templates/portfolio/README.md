# Surf Wallet Portfolio

A Next.js 16 (App Router) app on `@surf-ai/sdk` that shows the holdings of one EVM
wallet and how its total value moved over the last 24 hours.

## Features

- `GET /api/portfolio?address=0x…[&rows=all]`: two SDK calls (wallet detail and 24h net worth), cached for 60 seconds per address
- Token list capped at 50 rows; the rest are counted and summed, and "Show all" lists them from the same cached call; Surf drops unverified (often spam) tokens upstream
- Holdings and value history fail independently, so one outage does not hide the other
- The API key stays on the server; loopback-only server with `Host`, `Origin` and Fetch Metadata checks
- No remote logos, fonts or scripts; no automatic retries; no built-in sample wallet

## Prerequisites

- Node.js 22.18+ (or 24)
- `@surf-ai/sdk` vendored at `./vendor/sdk` (the Surf Dev Kit scaffold copies it)
- A Surf API key or a Surf CLI login: wallet data is not available anonymously

## Configuration

Create `.env.local` (gitignored):

```bash
SURF_API_KEY=your_api_key
```

Do not set `SURF_AUTH_MODE=anonymous` for this app; the route refuses to run in that mode.

## Scripts

```bash
npm ci --ignore-scripts
npm run dev       # http://127.0.0.1:3000
npm run build
npm run start     # http://127.0.0.1:3000
npm run typecheck
npm test
```

## What the numbers mean

The value change compares the newest net-worth sample with the sample about 24 hours
earlier; with a shorter history it is left empty. It includes deposits and
withdrawals, so it is not profit and loss. A part that fails to load is shown as
unavailable, never as an empty wallet. See `AGENTS.md` for the full contract and `docs/server-api.md` for the server layer.

Commit `vendor/sdk` and `package-lock.json`; never commit `.env*`, `.next/` or `node_modules/`.
