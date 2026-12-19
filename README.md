# Surf Dev Kit

Build local apps and dashboards with crypto and US equity data.

Paste this request into a coding agent that can run shell commands and load user skills.

> Read https://raw.githubusercontent.com/asksurf-ai/surf-devkit/main/INSTALL.md and install and verify Surf Dev Kit for this agent.

Start a new session. Ask for a local BTC dashboard to use `surf-devkit`, or
ask for a stock price to use `surf`. Both managed skills check for updates
when used, at most once a day online. Set `SURF_DEVKIT_AUTO_UPDATE=0` to
disable checks. See [the agent guide](docs/agents.md) for manual setup,
file locations and API keys.

| Path | Contents |
| --- | --- |
| `skills/surf-devkit/` | Local app development skill |
| `skills/surf/` | [Public data skill](https://github.com/asksurf-ai/surf-skills) pinned in `vendor/surf-skills.json` with a Dev Kit update check |
| `bin/install-skills.mjs` | Offline installation and migration |
| `templates/` | Six Next.js 16 app templates (`starter`, `market`, `screener`, `portfolio`, `research`, `social`) and the files they share in `templates/_shared/` |
| `packages/sdk/` | `@surf-ai/sdk` 2.0: a dependency-free data client for Node.js |
| `bin/create-surf-app.mjs` | Creates a new app from a template |

## Distribution

- **Release ZIP**: the complete kit (skills, templates, SDK and
  scaffolder) as one archive with a published SHA-256. Check the hash before
  unpacking it.
- **GitHub release** (immutable, verifiable with `gh release verify`):
  the same content; the agent install commands below read from it.
- **No npm packages.** Neither the kit nor `@surf-ai/sdk` is published to npm;
  generated apps carry their own copy of the SDK in `vendor/sdk`.

## Requirements

- Node.js **22.18 or later** (or 24), with npm. The template's tests run
  TypeScript files directly, which older Node 22 releases cannot do.
- macOS or Linux (Windows is untested)
- Optional: the GitHub CLI (`gh`), signed in, for signature verification.
  With `gh` signed in, the runbook and updater run in **signed mode** and
  verify release signatures and CLI build attestations cryptographically.
  Without a signed-in `gh`, they run in **anonymous mode** over HTTPS against
  GitHub's public API without signature verification.
- Optional: the `surf` CLI, version **1.0.12 or later**

## Before you install: supply chain

- **Work in an isolated environment** (a separate user account, VM or
  container) that holds no production credentials: no cloud keys, deploy
  tokens or admin sessions. Installing and building an app runs third-party
  npm packages with your user's access to files and the network.
- **Install app dependencies with `npm ci --ignore-scripts`.** It installs
  exactly what `package-lock.json` pins, checks every package's integrity
  hash, and runs no package install scripts. The template needs none.
- **Verify before you run.** Every install step below checks a signature
  first and stops if the check fails. Do not skip or weaken a check that fails.
- **Release verification needs immutable releases.** `gh release verify`
  only succeeds for a GitHub release published as immutable. If it fails for
  a release, that release is not verified: stop, do not fall back to an
  unverified download.

## 1. Install the surf CLI (optional, v1.0.12+)

The CLI lets your agent query Surf data from the terminal and can store your
API key. This manual command needs a signed-in GitHub CLI (`gh`); without
`gh`, use [INSTALL.md](INSTALL.md) instead. It installs from GitHub Releases
after checking that `install.sh` was built by the surf-cli release workflow
for that tag:

```sh
(
  set -eu
  VERSION=v1.0.12
  DIR=$(mktemp -d)
  trap 'rm -rf "$DIR"' EXIT
  cd "$DIR"
  curl -fsSLO \
    "https://github.com/asksurf-ai/surf-cli/releases/download/${VERSION}/install.sh"
  gh attestation verify install.sh --repo asksurf-ai/surf-cli \
    --signer-workflow asksurf-ai/surf-cli/.github/workflows/release.yml \
    --source-ref "refs/tags/${VERSION}" --deny-self-hosted-runners
  sh install.sh "$VERSION"
  SURF="$HOME/.local/bin/surf"
  "$SURF" --version
  "$SURF" telemetry disable
)
```

The script then checks the binary against the release checksums. The block
stops at the first step that fails and exits non-zero, so nothing runs after a
failed download, check or install; its temporary folder is removed either way.
It then runs the new binary by its install path, `~/.local/bin/surf`, never an
older `surf` found on `PATH`: `--version` must print 1.0.12 or later, and the
last line turns off the CLI's anonymous usage reporting (optional; drop it to
keep reporting on). The block has no comments, so it also pastes into zsh,
which by default treats `#` as a command. Other
platforms and a binary-only install are described in the
[surf-cli README](https://github.com/asksurf-ai/surf-cli#install).

Versions before 1.0.12 cannot update themselves safely: do not run
`surf install` with them. Reinstall with the steps above.

## 2. Add the skills to your agent

Run [INSTALL.md steps 2–3](INSTALL.md#2-check-the-prerequisites) to get a
verified clone. Replace `__TAG__` with the printed tag and use your own
[user skills directory](INSTALL.md#5-install-the-skills).

```sh
node "$HOME/.surf-devkit/__TAG__/bin/install-skills.mjs" --dir "$HOME/.agents/skills"
```

Start a new session. The same command migrates recognized v0.1.x installs.
The installer preserves independent skills and reports conflicts.

The generated app turns off Next.js telemetry. The app's Surf data requests carry a label in their
`User-Agent` (kit version, template, coding agent; no path, key or ID), which
Surf uses to count Dev Kit usage. Run the app with `DO_NOT_TRACK=1` or
`SURF_TELEMETRY_DISABLED=1` to leave it out; `surf telemetry disable` covers
only the CLI's own reporting. See the SDK README, "Dev Kit label".

## 3. Create an app

From the verified release ZIP or a verified release clone:

```sh
node bin/create-surf-app.mjs my-app &&
  cd my-app &&
  npm ci --ignore-scripts &&
  env -u SURF_API_KEY SURF_AUTH_MODE=anonymous npm run dev
```

Open <http://127.0.0.1:3000>. The dev server listens on `127.0.0.1` only.

That app is the default `market` template. Pick another with `--template`
(before or after the folder name); `node bin/create-surf-app.mjs --help` lists
them:

| Template | What it shows |
| --- | --- |
| `starter` | The smallest SDK example: one route, one BTC price chart |
| `market` (default) | BTC and ETH prices, a 30-day chart and candlesticks |
| `screener` | Top tokens by market cap with filters, sorting and a heatmap |
| `portfolio` | Holdings (top 50 tokens) and 24h net-worth change, deposits and withdrawals included, of an EVM wallet you enter. **Needs an API key**: wallet data is not available anonymously |
| `research` | One project: fundamentals, funding and Surf AI news summaries |
| `social` | Trending projects, KOL ranking and the fear & greed index |

```sh
node bin/create-surf-app.mjs --template screener my-screener
```

Every template has the same dependencies and lockfile, keeps the SDK on the
server, and shows only data the Surf API returns: no sample or placeholder
numbers. All but `portfolio` run on the free anonymous allowance; `portfolio`
answers 401 until you configure a key, and each wallet lookup is billed to it. Each app carries a `README.md` and an `AGENTS.md` for coding agents
that change it.

`create-surf-app` needs no install and no network. It copies only the files
named in `bin/release-files.json`, refuses a directory that already exists and
is not empty, and never overwrites files; the commands above are chained, so
npm never runs when it refuses. The new app gets the template, a copy
of the SDK in `vendor/sdk`, a `package-lock.json`, and a `.gitignore` that keeps
`.env*` files out of git. Commit `vendor/sdk` and `package-lock.json` with your
app: a fresh clone then installs with `npm ci --ignore-scripts`.

The last command above is the safe first run: it ignores any key in your shell
and any key saved by the CLI, and uses the free anonymous allowance. Do not
put `SURF_API_KEY` in `.env.local` while you are trying it out; Next.js loads
that file regardless of the shell, and the app reports a configuration error
when both are set.

Other commands in the app: `npm run build`, then `npm run start` (also on
`127.0.0.1:3000`).

## API keys and credits

| | Without a key | With a key |
| --- | --- | --- |
| Allowance | 30 free credits per day (per IP address) | Billed to your API credit balance |
| When it runs out | `402` until the next day | `402` until you top up or subscribe |

- Getting a key moves you to paid usage: calls with a key are charged to your
  API credit balance, and a new account's balance starts at zero. Keep using
  the app without a key if you only need the free allowance.

How the SDK finds credentials, in order:

1. `SURF_API_KEY` in the environment (for the app: the shell or `.env.local`)
2. the key saved by `surf auth --api-key`
3. none: anonymous

`SURF_AUTH_MODE=anonymous` skips steps 1 and 2; setting it together with
`SURF_API_KEY` is an error. Keys found on the machine are sent only to the
public Surf API. See [packages/sdk/README.md](packages/sdk/README.md) for details.

Errors:

- **401**: the key was rejected. The SDK never falls back to anonymous
  access when a key is set; fix or remove the key.
- **402**: out of credits. Retrying will not help; wait for the daily reset
  (anonymous) or add credits (key).

Keep keys on the server: only use `SURF_API_KEY` in server code (route
handlers, `server-only` modules). Never put it in a `NEXT_PUBLIC_` variable or
commit an `.env` file.

## Limits

- Six templates, all read-only views of Surf data. Apps run locally;
  deploying one is up to you.
- Data only. No database, no LLM or image generation, no hosting.
- The SDK covers the public data API; it does not send your key to other hosts.

## Developing this repository

Checks use only Node.js built-ins; the scripts pass child processes a minimal
environment, not your credentials (they do not isolate files). The last two
install and build a generated app with third-party packages, so they need the
public npm registry: run them in an isolated environment.

```sh
npm test                 # scaffolder, scanners, contracts, skills (node --test)
npm run check:sdk        # SDK tests
npm run check:manifests  # compatibility manifest and skills
npm run check:vendor     # compare the locked data skill with upstream (network)
npm run check:public     # credentials, private hosts and binaries in git and npm pack output
npm run check:app        # create an app, npm ci --ignore-scripts, typecheck, tests, SDK types, build
                         #   (-- --template <name> for another template, -- --all for every one)
npm run check:archive    # git archive HEAD → each template's app → commit; default app → clone → npm ci --ignore-scripts, build
npm run check            # all of the above
```

The browser end-to-end test runs in CI only; see [docs/e2e.md](docs/e2e.md).

`bin/release-files.json` lists every file an app receives: the shared files
in `templates/_shared` (`package.json`, the one `package-lock.json`,
`tsconfig.json`, `next.config.ts`, `LICENSE`, the shared server layer and the
shared UI described in `templates/_shared/docs/ui.md`), the chosen template's own files
in `templates/<name>`, and `packages/sdk`. A shared file and a template file
may not have the same path. A test keeps the list equal to the tracked files
and the SDK's packed files; after adding or removing a template file, run
`node scripts/release-files.mjs --write`.

## License

[MIT](LICENSE)
