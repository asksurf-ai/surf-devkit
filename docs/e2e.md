# Browser end-to-end test

`.github/workflows/e2e.yml` runs `scripts/e2e/run-e2e.mjs` on GitHub-hosted
Ubuntu with Node 24 and read-only repository access. It uses no secrets, no API
key and no npm packages beyond the generated app's own lockfile.

## What it does

1. `node bin/create-surf-app.mjs` into a new directory, `npm ci --ignore-scripts`,
   `npm run build`.
2. For each scenario, `npm run start` on a free `127.0.0.1` port with an empty
   `HOME` and `SURF_AUTH_MODE=anonymous`, then stops the process group and
   checks the port is free again.
3. `scripts/e2e/upstream-guard.mjs` is preloaded into the server
   (`NODE_OPTIONS=--import=…`). The app, `/api/market` and `@surf-ai/sdk` run
   unchanged. The guard allows only `GET /gateway/v1/market/price` with
   `symbol=BTC|ETH&time_range=30d` and no credential header; any other fetch or
   non-loopback socket is refused and fails the test. No page request is made
   until the guard reports it is active in the Next.js server process. It
   checks the template's `fetch` and Node TCP connections only; it is a test
   harness, not a sandbox that can stop arbitrary code.
4. The system Google Chrome (headless, sandbox on, throwaway profile, background
   services off, only `127.0.0.1` reachable) is driven over the DevTools
   protocol with Node.js built-ins, at 1440×900 and 390×844.

## Synthetic run (every pull request and push to main)

No request reaches the Surf API. Scenarios, each with its own server (no shared cache):

- **ok** (desktop, then mobile): 720 hourly synthetic points per coin. Checks
  the API body against the series, both asset cards, BTC/ETH switching,
  24H/7D/30D sample counts, hover (desktop) and touch (mobile) tooltips, no
  horizontal overflow, no console errors, browser requests loopback only,
  exactly two upstream requests (the mobile load is served from the cache).
- **401** (desktop) and **402** (mobile): error banner with auto-retry off, no
  chart and no prices shown, no sensitive text, no retry after 3 s (one
  `/api/market`, two upstream requests).

Screenshots, `summary.md` and `results.json` are uploaded as the
`e2e-synthetic-evidence` artifact; the job summary lists every check.

## Live run (one request per coin, on request only)

To check the real anonymous API once: open a **draft** pull request from a
branch of this repository with `[live-e2e]` in its title, then mark it
**Ready for review**. That run's first attempt loads the page once: one
`GET /api/market`, one anonymous upstream request per coin, never a retry. It
checks sample count, ascending hourly times, a ~30-day span, freshness and that
the page shows the API's latest price. It prints and stores no prices or raw
responses. A 401, 402, 429 or network failure fails the step with the status;
it is not retried and does not count as a pass. Re-runs, pushes, other pull
requests and main never run it. Every Ready for review event starts a new
run with its own live request, so switch the pull request to ready once; the
server output is not printed in live runs.

## Running it yourself

It installs third-party packages and starts a server and Chrome, so every mode
(including `--build`) refuses to run outside CI unless `SURF_E2E_ALLOW_LOCAL=1`
is set. Use a disposable Linux machine with Google
Chrome and Node 24, no credentials on disk:

```sh
SURF_E2E_ALLOW_LOCAL=1 node scripts/e2e/run-e2e.mjs --build /tmp/e2e-app
SURF_E2E_ALLOW_LOCAL=1 node scripts/e2e/run-e2e.mjs --upstream synthetic --app /tmp/e2e-app --out /tmp/e2e-evidence
```

`CHROME_PATH` selects another Chrome binary. The guard itself is covered
offline by `npm test` (`test/e2e-guard.test.mjs`).
