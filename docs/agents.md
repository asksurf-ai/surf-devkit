# Using the Surf Dev Kit with coding agents

The kit adds two skills to your coding agent:

| Skill | What it does |
|---|---|
| [`surf`](../skills/surf/SKILL.md) | Answers questions with live crypto and US-equity data through the Surf CLI: prices, wallets, tokens, Hyperliquid traders, SEC financials, on-chain SQL jobs and more. |
| [`surf-devkit`](../skills/surf-devkit/SKILL.md) | Scaffolds a local Next.js app from one of the kit's six templates (`starter`, `market`, `screener`, `portfolio`, `research`, `social`), installs it with npm, builds it, runs it on `127.0.0.1` and checks that its API route (for `market`, `/api/market`) returns data. |

Use the [agent runbook](../INSTALL.md) or follow the manual steps below.
You need Node.js 22.18+, npm, git and curl; the GitHub CLI (`gh`) is optional.
With `gh` signed in, the runbook and updater run in **signed mode** and verify
release signatures and CLI build attestations cryptographically. Without a
signed-in `gh`, they run in **anonymous mode** over HTTPS against GitHub's
public API without signature verification (automatic CLI updates still require
signed mode).
The kit installs no hooks, MCP servers or background services.

## 1. Install the Surf CLI

Both skills need Surf CLI **1.0.12 or newer**. This manual command needs a
signed-in GitHub CLI (`gh`); without `gh`, use the
[agent runbook](../INSTALL.md) instead. Install it from GitHub Releases:

```bash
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

Every install step in this guide checks a signature before it runs anything,
and none pipes a download into a shell. Here `gh attestation verify` (needs
the [GitHub CLI](https://cli.github.com) signed in) checks that `install.sh`
was built by the surf-cli release workflow for that tag; the script then
checks the binary against the release's checksums and attestation and puts
`surf` in `~/.local/bin`. The block stops at the first step that fails and
exits non-zero, removes its temporary folder either way, and calls the new
binary by that path, never an older `surf` on `PATH`: `--version` must print
1.0.12 or later, and the last line turns off the CLI's anonymous usage
reporting (optional). Add `~/.local/bin` to your `PATH` if your shell cannot
find `surf`.

Check it works (no key needed):

```bash
surf market-price --symbol BTC
```

## 2. Install the skills

Run [INSTALL.md steps 2–3](../INSTALL.md#2-check-the-prerequisites).
They verify the immutable release, clone its tag and check the tag object.
Stop on any error. Use the exact tag printed in step 3 in place of
`__TAG__`. Substitute your user skills folder from the
[directory table](../INSTALL.md#5-install-the-skills) for this example.

```bash
node "$HOME/.surf-devkit/__TAG__/bin/install-skills.mjs" --dir "$HOME/.agents/skills"
```

Repeat `--dir` for multiple agents. Start a fresh session and check that
your skill picker lists both names. Project skills may take precedence.
An existing independent `surf` stays in place. For an old plugin installed
from GitHub, review its source and scope and follow the manual removal
instructions printed by the installer only if you want to retire it.

## 3. Where the files land

| Location | Contents |
| --- | --- |
| `~/.surf-devkit/<tag>/` | Verified clone with the templates, SDK, scaffolder and updater. Leave each version unchanged. |
| `<skills>/surf-devkit`, `<skills>/surf` | Each managed folder holds SKILL.md and a `.surf-devkit.json` file with version and hashes. |
| `~/.surf-devkit/installs.json` | User directories and resolved locations for refresh. |
| `~/.surf-devkit/.update-check` | Time, tag and verified Git object of the last successful check. |
| `~/.agents/.skill-lock.json` or `$XDG_STATE_HOME/skills/.skill-lock.json` | Legacy local entries are removed after migration, with a timestamped backup alongside. |

To uninstall, close the agent, remove that directory's entry from
`installs.json` and remove only the managed skill folders after checking
their markers and saving any edits. Other agents may share the directory.

## 4. API keys and credits

You do not need a key to start: without one you get **30 free credits per
day per IP address**. Each response reports its cost in `meta.credits_used`;
simple lookups cost 1–3 credits. When the free credits run out, commands fail
with HTTP 402 until the next day.

For more, get an API key at https://agents.asksurf.ai; calls are then billed
to your account's API credits. Save the key yourself, in your own terminal,
and never paste it into the agent chat:

```bash
read -rs SURF_KEY && surf auth --api-key "$SURF_KEY"; unset SURF_KEY
```

`SURF_API_KEY` in the environment overrides the saved key. A generated app
can also read `SURF_API_KEY` from its `.env.local`, which is gitignored; add
that line yourself. Never put a key in a `NEXT_PUBLIC_*` variable.

To run a generated app without any key, even if one is saved, use
`env -u SURF_API_KEY SURF_AUTH_MODE=anonymous npm run dev`. Do not set
`SURF_AUTH_MODE=anonymous` together with `SURF_API_KEY`: the SDK refuses to
start a request with both. `surf-devkit` always verifies this way. If both are
set because your `.env.local` holds a key, the agent stops and asks you; it
does not read that file, change your key, or switch to a run that spends
your credits.

Both skills tell the agent not to retry a 401 (bad key) or a 402 (credits
used up): retrying cannot fix either.

## 5. Try it

Ask your agent:

- "What is the BTC price right now?" (uses `surf`)
- "Build me a local dashboard of BTC and ETH prices." (uses `surf-devkit`)

For the second, the agent creates a new folder and, stopping at the first
failure, runs `npm ci --ignore-scripts` and `npm run build`. It then starts the app anonymously
on `127.0.0.1` (port 3000 unless taken), checks `/api/market`, stops the
server and hands you the folder and URL. Ask for a screener, a wallet
tracker, a project research page or a social board and it picks the matching
template instead. The wallet tracker (`portfolio`) needs your own API key: the
agent checks it anonymously only up to the 401 the route answers without one.

## 6. Telemetry

- Surf CLI: `surf telemetry disable`, or set `SURF_TELEMETRY_DISABLED=1`.
- The app template runs Next.js with `NEXT_TELEMETRY_DISABLED=1`.
- Apps include the kit version, template and agent product slug in their
  existing Surf requests. A single Claude Code, Codex or DeepSeek Harness
  environment marker takes precedence over `--agent`. Invalid slugs become
  `unknown`. Set `DO_NOT_TRACK=1` or `SURF_TELEMETRY_DISABLED=1` when running
  the app to omit the label. The CLI switch affects only CLI reporting.
- In Claude Code, `surf feedback` can send recent conversation turns.
  Review what will be sent before consenting.

## 7. Automatic updates

Both installation methods use the same updater when either managed skill
runs. Set `SURF_DEVKIT_AUTO_UPDATE=0` to disable it. A successful check
suppresses network checks for 24 hours. Offline, the updater can reuse a
previously verified checkout after checking it again locally.

The updater checks the latest immutable release (verifying its signature with
`gh release verify` in signed mode, or reading the tag object over HTTPS from
GitHub's public API in anonymous mode), compares the tag object and checks
the checkout. A newer release runs its
own installer with `--refresh` for all registered directories. A fresh session
loads changes. The CLI update step requires a signed-in GitHub CLI and a
verified Surf CLI build of at least 1.0.12. A failed check leaves the current
session usable. For a failed migration, rerun step 5 and review any backups.
