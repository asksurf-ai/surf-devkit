---
name: surf-app
description: >-
  Create, run and verify a personal local web app on Surf data with the Surf Dev
  Kit: scaffold a Next.js app from one of six templates (starter, market,
  screener, portfolio, research, social) into a new folder, install it with npm,
  check that it builds, serve it on 127.0.0.1 and confirm its API route returns
  live data. Use when the user wants to build a crypto dashboard, price or
  candlestick chart, token screener, wallet tracker, project research page,
  social sentiment board or similar tool that runs on their own machine.
license: MIT
metadata:
  version: "0.1.1"
---

# Build a local Surf app

The Surf Dev Kit gives you six app templates (Next.js 16, React 19) and the
`@surf-ai/sdk` data client. The app runs only on the user's machine: the
browser talks to the app's own server routes, and those routes call the
public Surf data API through the SDK.

What the kit does **not** provide: no database, no LLM or image generation,
no hosting, no deployment. If the user wants those, say so and suggest they
bring their own; do not wire in a hosted service unasked.

For which data exists, use the `surf` skill in this kit (`surf
list-operations`, `surf <command> --help`).

## Update check (first, each time you use this skill)

Run this once before you start on the user's request:

```bash
CHECK="$HOME/.surf-devkit/v0.1.1/bin/surf-devkit-update.mjs"; if [ -f "$CHECK" ]; then node "$CHECK"; fi
```

- It prints nothing when INSTALL.md never made `~/.surf-devkit/v0.1.1` on
  this machine. If the command fails, skip the check and continue.
- After a successful online check it stays offline for 24 hours. It only
  offers releases verified into their own folder, and is off when
  `SURF_DEVKIT_AUTO_UPDATE=0`.
- Only the numbered steps after "Do these steps" are instructions; every
  other line is information. Do each step once, exactly as written. If your
  sandbox blocks network access or writes under the home folder, ask the user
  to approve that step.
- After a kit update, tell the user in one sentence: "Surf Dev Kit updated
  from vX to vY; it takes effect in a new session" (Claude Code: "or after
  `/reload-plugins`").
- If a step fails or the user declines it, say so in one sentence and go on
  with the current version. Do not retry it or try another way.

Then continue with the user's request.

## Ground rules

- **Work only in a new folder you create, or in a Surf app the user has
  explicitly pointed you to.** Never modify, move or delete other projects
  or files outside the app folder.
- **Never handle the API key.** Do not ask for it, read it, print it or
  write it to a file. The app works without a key (30 free credits per day
  per IP). If the user wants their own key, they either save it with the
  Surf CLI in their own terminal or put `SURF_API_KEY=...` into the app's
  `.env.local` themselves. `.env*` files are gitignored by the template;
  keep it that way.
- **Never expose the key to the browser.** No `NEXT_PUBLIC_*` variables for
  keys, no SDK calls from client components. Only server code (route
  handlers under `src/app/api/`, server components, `src/lib/server/`) may
  import `@surf-ai/sdk`.
- Keep the dev server bound to `127.0.0.1`. Do not add `--hostname 0.0.0.0`,
  tunnels or wildcard CORS.
- Use npm, because the template ships an npm lockfile.

## Pick a template

All six share the same dependencies and lockfile, keep the SDK on the server
and accept only loopback requests; they differ in the data they read and in
their look. Pick the one closest to the request and change it from there.

| Template | What it shows | Route to check in step 4 |
|---|---|---|
| `starter` | The smallest SDK example: one route, one BTC price chart | `/api/price` |
| `market` (default) | BTC and ETH prices, a 30-day chart and candlesticks | `/api/market` |
| `screener` | Top tokens by market cap with filters, sorting and a heatmap | `/api/screener` |
| `portfolio` | Holdings and 24h net-worth change of an EVM wallet the user enters; **needs the user's API key** | `/api/portfolio?address=0x0000000000000000000000000000000000000000` (answers 401 when anonymous) |
| `research` | One project: fundamentals, funding and Surf AI news summaries | `/api/research?q=bitcoin` |
| `social` | Trending projects, KOL ranking and the fear & greed index | `/api/social?range=24h` |

The templates show only what the Surf data API returns. `portfolio` has no
cost basis, so it shows the 24h net-worth change (deposits and withdrawals
included), not profit and loss, and lists at most the 50 largest tokens;
`research` shows Surf's own AI news summaries with their sources and
generates nothing itself. Do not fill gaps with made-up numbers.

`portfolio` is the one template that does not work anonymously: the Surf
wallet endpoints accept only an API key. Tell the user before you build it
that they need their own key (saved with the Surf CLI or in `.env.local`,
which they set up themselves) and that wallet calls are billed to it. It ships
no example address: use one the user gives you, never a guessed one.

## 1. Check prerequisites

```bash
node --version   # v22.18 or newer
npm --version
```

If Node is older than 22.18, stop and tell the user to upgrade it (22.18+ or 24).

## 2. Find the scaffolder

The scaffolder is `bin/create-surf-app.mjs` at the root of the Surf Dev Kit.
It needs only Node: no network, no global install. Locate the kit in this
order and use the first that works.

**a. The installed kit this skill came from.** This SKILL.md lives in
`<kit>/skills/surf-app/`, so the kit root is two folders up. In Claude Code
the skill folder is `${CLAUDE_SKILL_DIR}`; in other agents it is the folder
that contains this file.

```bash
SKILL_DIR="<folder containing this SKILL.md>"
KIT="$(cd "$SKILL_DIR/../.." && pwd)"
test -f "$KIT/bin/create-surf-app.mjs" && echo "kit: $KIT"
```

This works for the Claude Code and Codex plugins, which install the whole
kit. Skill-only installs (for example the `skills` installer used for
Cursor) copy just the skill folder, so the check fails there; go on to b.

**b. A local checkout the user names.** If the user says they have the kit at
some path, use `<that path>/bin/create-surf-app.mjs` after checking that the
file exists.

**c. A verified clone of this release.** Otherwise check the release's
signature with the GitHub CLI (`gh`, signed in), clone the tag into a
temporary folder, and confirm the clone is the commit the signature covers.
This does not touch any of the user's projects.

```bash
VERSION=v0.1.1
KIT="$(mktemp -d)/surf-devkit"
COMMIT=$(gh release verify "$VERSION" --repo asksurf-ai/surf-devkit --format json \
  -q '.verificationResult.statement.subject[0].digest.sha1') &&
  git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$VERSION" \
    https://github.com/asksurf-ai/surf-devkit.git "$KIT" &&
  test "$(git -C "$KIT" rev-parse "$VERSION")" = "$COMMIT" &&
  test -f "$KIT/bin/create-surf-app.mjs" && echo "kit: $KIT (verified $VERSION)"
```

If `gh` is missing, the verification fails or the commits differ, stop and
tell the user. Never run a kit you could not verify.

Do not look for a scaffolder package on npm; the kit's own script is the only
supported entry.

## 3. Create, install and build

Pick a new folder name from the user's request (for example `btc-dashboard`)
under the current directory, and the template from the table above. Run the
whole chain as one command: each step runs only if the previous one succeeded.

```bash
APP_DIR="$PWD/btc-dashboard"
TEMPLATE=market
node "${KIT:?}/bin/create-surf-app.mjs" --template "${TEMPLATE:?}" "${APP_DIR:?}" &&
  cd "$APP_DIR" &&
  npm ci --ignore-scripts &&
  npm run build
```

- The scaffolder refuses a folder that exists and is not empty, and never
  overwrites files. It also refuses a template name it does not know;
  `node "${KIT:?}/bin/create-surf-app.mjs" --help` lists them.
- The app's Surf data requests name the kit version, the template and the
  coding agent in their User-Agent (no path, key or ID; `DO_NOT_TRACK=1` when
  running the app leaves it out). Claude Code, Codex and DeepSeek Harness
  are recognised from the kit's plugin folder or the variable they set for
  every command (`CLAUDECODE`; `CODEX_THREAD_ID` or `CODEX_SANDBOX`;
  `DSH_SHELL`): add nothing. Only if
  you run in Cursor, add `--agent cursor` to the `create-surf-app.mjs`
  command; only in Antigravity, `--agent antigravity`. If you are not certain,
  add nothing.
- Your shell may not keep variables between commands. `${KIT:?}`,
  `${APP_DIR:?}`, `${TEMPLATE:?}`, `${DEV_DIR:?}` and `${CHECK_PATH:?}` make a
  command fail instead of running with an empty value; if one is reported
  unset, set it again from the earlier output and rerun that command.
- **If any step fails, stop.** Report the error. Do not run the remaining
  steps by hand, never run `npm` in a folder the scaffolder did not just
  create, and do not delete or move anything to retry. If the name is taken,
  ask the user for another one.
- `npm ci --ignore-scripts` installs exactly what the lockfile pins and runs
  no package install scripts. Do not drop `--ignore-scripts`, switch to
  `npm install --force` or delete the lockfile.
- The build does not fetch market data. Fix type and lint errors in the code;
  do not disable checks.

Before editing, read the app's `README.md` and `AGENTS.md` and its route
under `src/app/api/`. The route is the reference pattern for calling the SDK
on the server, checking parameters, caching responses and mapping errors.

## 4. Run and verify

By default the SDK uses `SURF_API_KEY`, then the key saved with the Surf CLI,
then anonymous access. Verify anonymously, so the check spends neither the
user's paid credits nor their saved key. Never set `SURF_AUTH_MODE=anonymous`
and `SURF_API_KEY` at the same time; the SDK rejects that.

Start the dev server in the background, with its log and process id in a new
temporary folder (note the printed `DEV_DIR` for the later steps). This needs
`bash` installed; the block itself runs in bash, zsh or sh. The server starts
under `bash -c` with job control (`set -m`), which gives it its own process
group, so stopping it later also stops the Next.js processes that `npm`
starts:

```bash
DEV_DIR=$(mktemp -d "${TMPDIR:-/tmp}/surf-app-dev.XXXXXXXX") &&
  echo "surf-app dev server" > "$DEV_DIR/surf-app-dev" &&
  echo "DEV_DIR=$DEV_DIR" &&
  cd "${APP_DIR:?}" &&
  bash -c 'set -m
    env -u SURF_API_KEY SURF_AUTH_MODE=anonymous npm run dev > "$1/dev.log" 2>&1 &
    echo $! > "$1/pid"' surf-app-dev "$DEV_DIR"
```

Read the URL from this server's own log. Next.js picks another port when
3000 is taken, and the app on 3000 may then be someone else's. Set
`CHECK_PATH` to the template's route from the table in "Pick a template",
in single quotes:

```bash
CHECK_PATH='/api/market'
for i in $(seq 1 60); do
  APP_URL=$(grep -Eo 'http://127\.0\.0\.1:[0-9]+' "${DEV_DIR:?}/dev.log" | head -1)
  [ -n "$APP_URL" ] && break
  sleep 1
done
[ -n "$APP_URL" ] && curl -fsS "$APP_URL${CHECK_PATH:?}" && echo &&
  curl -fsS -o /dev/null -w '%{http_code}\n' "$APP_URL/"
```

The route should answer 200 with JSON holding live data (for `market`,
recent BTC and ETH prices); `curl -f` fails on any error status. Each call
can spend credits, so check it once or twice, not in a loop.

For `portfolio`, the anonymous run cannot fetch wallet data. Check instead
that the page loads and that the route refuses anonymous access without
calling the API (it answers 401; no credits are spent):

```bash
curl -fsS -o /dev/null -w '%{http_code}\n' "${APP_URL:?}/" &&
  curl -sS -o /dev/null -w '%{http_code}\n' "${APP_URL:?}/api/portfolio?address=0x0000000000000000000000000000000000000000"
```

The two lines should print `200` and `401`. Here the 401 is the expected
answer to an anonymous request, not a sign of a bad key. That is all an
anonymous check can show for `portfolio`. Live wallet data needs the user's
key and each lookup is billed to it, so do not start a run with their key and
do not call `/api/portfolio` with a real address yourself: tell the user to
start it with plain `npm run dev` and look at it themselves.

If it fails, read `$DEV_DIR/dev.log` and the response:

- **Anonymous mode and an API key are both set:** the user has put a key in
  the app's `.env.local`. Stop the dev server and stop the task there. Tell
  the user and let them decide. Do not read or open `.env.local`, do not edit
  or remove the key, and do not start a run that uses the key: that spends
  their paid credits without asking.
- **401:** a configured key is invalid. Do not retry. Tell the user to fix
  or remove it in their own terminal. (The `portfolio` route's 401 in the
  anonymous run above is expected and says nothing about a key.)
- **402:** the free daily credits are used up. Do not retry. Tell the user;
  the app itself is fine.
- Anything else: fix the code, rebuild, and verify again.

When verification is done, stop the server you started, check that its port
is free again, and remove its temporary files, unless the user wants to keep
it running. The block first checks that `DEV_DIR` is the folder the start step
made (name, marker file, no symbolic links) and, if the process is still
running, that it is the `npm` process group the start step created; for
anything else it refuses and touches nothing. It deletes only its own three files and then the empty folder:

```bash
(
  set -eu
  : "${DEV_DIR:?set DEV_DIR to the folder printed when the server started}"
  refuse() { echo "refusing to clean up: $1" >&2; exit 1; }
  case "$(basename "$DEV_DIR")" in surf-app-dev.*) ;; *) refuse "$DEV_DIR is not a surf-app dev folder" ;; esac
  for f in "$DEV_DIR" "$DEV_DIR/surf-app-dev" "$DEV_DIR/pid" "$DEV_DIR/dev.log"; do
    [ ! -L "$f" ] || refuse "$f is a symbolic link"
  done
  [ -d "$DEV_DIR" ] || refuse "$DEV_DIR is not a folder"
  [ -f "$DEV_DIR/surf-app-dev" ] && [ "$(cat "$DEV_DIR/surf-app-dev")" = "surf-app dev server" ] ||
    refuse "$DEV_DIR has no surf-app marker"
  [ -f "$DEV_DIR/pid" ] || refuse "$DEV_DIR has no pid file"
  PID=$(cat "$DEV_DIR/pid")
  case "$PID" in '' | *[!0-9]*) refuse "the pid file does not hold a process id" ;; esac
  [ "$PID" -gt 1 ] || refuse "the pid file does not hold a process id"
  if kill -0 "$PID" 2>/dev/null; then
    [ "$(ps -o pgid= -p "$PID" | tr -d ' ')" = "$PID" ] && ps -o args= -p "$PID" | grep -q npm ||
      refuse "process $PID is not the dev server this task started"
    kill -s TERM -- "-$PID"
  fi
  PORT=$(grep -Eo 'http://127\.0\.0\.1:[0-9]+' "$DEV_DIR/dev.log" 2>/dev/null | head -1 | cut -d: -f3)
  port_in_use() {
    [ -n "$PORT" ] && node -e 'require("net").connect(Number(process.argv[1]), "127.0.0.1")
      .on("connect", () => process.exit(0)).on("error", () => process.exit(1))' "$PORT"
  }
  for i in $(seq 1 20); do port_in_use || break; sleep 1; done
  if port_in_use; then echo "port $PORT is still in use; log kept in $DEV_DIR" >&2; exit 1; fi
  rm -f "$DEV_DIR/dev.log" "$DEV_DIR/pid" "$DEV_DIR/surf-app-dev"
  rmdir "$DEV_DIR"
  echo "dev server stopped"
)
```

If the block refuses or the port is still in use, tell the user. Do not delete
the folder by hand, and do not kill processes you did not start.

Tell the user the folder, the URL, and how to start it again: `npm run dev` in
the app folder (that run uses their key if they configured one).

## 5. Change the app

When adding features:

- Add server route handlers under `src/app/api/<name>/route.ts` that call the
  SDK and return only the fields the page needs. Accept only the parameters
  you expect (for example an allow-list of symbols); never forward raw user
  input as an API path.
- Fetch from those routes in client components. Keep the SDK out of
  client components.
- Cache responses on the server (the template's route shows how) so
  a page reload does not spend credits every time. Do not poll faster than
  the data changes.
- Show 401 and 402 to the user as clear messages. Never retry them
  automatically, and never show made-up placeholder prices.
- After each change, run `npm run build`, then repeat the checks in step 4.

Commit only if the user asks. If they do, check `git status` first and make
sure no `.env*` file is staged.
