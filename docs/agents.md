# Using the Surf Dev Kit with coding agents

The kit adds two skills to your coding agent:

| Skill | What it does |
|---|---|
| [`surf`](../skills/surf/SKILL.md) | Answers questions with live crypto and US-equity data through the Surf CLI: prices, wallets, tokens, Hyperliquid traders, SEC financials, on-chain SQL jobs and more. |
| [`surf-app`](../skills/surf-app/SKILL.md) | Scaffolds a local Next.js app from one of the kit's six templates (`starter`, `market`, `screener`, `portfolio`, `research`, `social`), installs it with npm, builds it, runs it on `127.0.0.1` and checks that its API route (for `market`, `/api/market`) returns data. |

The same `skills/` folder serves every agent. The kit installs no hooks and no
MCP servers, and it provides data only: no database, model or hosting.

## 1. Install the Surf CLI

Both skills need Surf CLI **1.0.12 or newer**. Install it from GitHub
Releases:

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

### Get a verified copy of the kit

Check the release signature, clone the tag, and confirm the clone is the
commit the signature covers:

```bash
VERSION=v0.1.0
COMMIT=$(gh release verify "$VERSION" --repo asksurf-ai/surf-devkit --format json \
  -q '.verificationResult.statement.subject[0].digest.sha1') &&
  git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$VERSION" \
    https://github.com/asksurf-ai/surf-devkit.git surf-devkit &&
  test "$(git -C surf-devkit rev-parse "$VERSION")" = "$COMMIT" &&
  echo "surf-devkit $VERSION verified"
```

Stop if this does not print `verified`. The steps below install from this
`./surf-devkit` folder. Claude Code and Codex can also install straight from
GitHub, shown after the local commands; run `gh release verify` first there
too.

### Claude Code

```bash
claude plugin marketplace add ./surf-devkit
claude plugin install surf-devkit@surf-devkit
```

Straight from GitHub:

```bash
gh release verify v0.1.0 --repo asksurf-ai/surf-devkit &&
  claude plugin marketplace add asksurf-ai/surf-devkit@v0.1.0 &&
  claude plugin install surf-devkit@surf-devkit
```

Inside a running session you can use `/plugin marketplace add …` and
`/plugin install surf-devkit@surf-devkit` instead; then run `/reload-plugins`
or start a new session.

Check: `claude plugin details surf-devkit@surf-devkit` lists
`Skills (2) surf, surf-app`. In a session the skills appear as
`surf-devkit:surf` and `surf-devkit:surf-app`.

Remove: `claude plugin uninstall surf-devkit@surf-devkit`.

### Codex

```bash
codex plugin marketplace add ./surf-devkit
codex plugin add surf-devkit@surf-devkit
```

Straight from GitHub:

```bash
gh release verify v0.1.0 --repo asksurf-ai/surf-devkit &&
  codex plugin marketplace add asksurf-ai/surf-devkit --ref v0.1.0 &&
  codex plugin add surf-devkit@surf-devkit
```

You can also install from the plugin browser (`/plugins` in a Codex session).
Start a new session after installing.

Check: `codex plugin list` shows `surf-devkit@surf-devkit` as
`installed, enabled` at version `0.1.0`.

Remove: `codex plugin remove surf-devkit@surf-devkit`.

### Cursor

Cursor uses the open [`skills`](https://github.com/vercel-labs/skills)
installer, pinned to version 1.10.1. The commands install it into a temporary
folder without running package scripts, check its npm registry signatures and
provenance, and only then run it, with its usage reporting turned off. It
needs the verified git clone from "Get a verified copy of the kit": run it
from the folder that holds `./surf-devkit`. If you only have the release ZIP,
make the verified clone first as shown above.

```bash
(
  set -eu
  KIT_DIR="$PWD/surf-devkit"
  KIT_HEAD=$(git -C "$KIT_DIR" rev-parse HEAD)
  KIT_TAG=$(git -C "$KIT_DIR" rev-parse 'v0.1.0^{commit}')
  test -n "$KIT_HEAD"
  test -n "$KIT_TAG"
  test "$KIT_HEAD" = "$KIT_TAG"
  SKILLS_DIR=$(mktemp -d)
  trap 'rm -rf "$SKILLS_DIR"' EXIT
  cd "$SKILLS_DIR"
  npm init -y > /dev/null
  npm install --ignore-scripts --no-audit --no-fund skills@1.10.1
  npm audit signatures
  DISABLE_TELEMETRY=1 DO_NOT_TRACK=1 "$SKILLS_DIR/node_modules/.bin/skills" add "$KIT_DIR" -g -a cursor -y
)
```

`KIT_DIR` is the clone verified above; the block checks that it is a git
clone still at the `v0.1.0` commit, and stops if either commit cannot be read. It stops at the first step that fails and exits non-zero,
and removes the installer's temporary folder either way.

`-g` installs for your user (in `~/.agents/skills/`). Without `-g` the
skills go into `.agents/skills/` of the current project, together with a
`skills-lock.json`.

Remove: run the same block with
`DISABLE_TELEMETRY=1 DO_NOT_TRACK=1 "$SKILLS_DIR/node_modules/.bin/skills" remove surf surf-app -g -a cursor -y`
as the last command.

This installer copies only the skill folders, not the rest of the kit. When
`surf-app` needs the scaffolder it uses a local checkout you point it to (such
as `./surf-devkit` above), or makes its own verified clone of `v0.1.0` in a
temporary folder.

### DeepSeek Harness (dsh)

DeepSeek Harness reads user skills from `$DSH_HOME/skills` (`~/.dsh/skills`
unless you set `DSH_HOME`), one folder per skill. The kit needs no installer
there: copy the two skill folders of the verified tag out of the clone. Run
this from the folder that holds `./surf-devkit`:

```bash
(
  set -eu
  KIT_DIR="$PWD/surf-devkit"
  DEST="${DSH_HOME:-$HOME/.dsh}/skills"
  HEAD_COMMIT=$(git -C "$KIT_DIR" rev-parse HEAD)
  TAG_COMMIT=$(git -C "$KIT_DIR" rev-parse 'v0.1.0^{commit}')
  CHANGES=$(git -C "$KIT_DIR" status --porcelain)
  test -n "$HEAD_COMMIT" && test "$HEAD_COMMIT" = "$TAG_COMMIT" && test -z "$CHANGES" || { echo "$KIT_DIR is not exactly v0.1.0; left it alone" >&2; exit 1; }
  is_dir() {
    node -e '
      const p = process.argv[1];
      try { console.log(require("fs").statSync(p).isDirectory()); }
      catch (e) {
        if (e.code === "ENOENT" || e.code === "ENOTDIR") console.log(false);
        else { console.error("Cannot check " + p + " (" + (e.code || e.message) + ")"); process.exitCode = 1; }
      }
    ' -- "$1"
  }
  BASE=$DEST
  DEST_DIR=$(is_dir "$DEST") || exit 1
  FOUND=$DEST_DIR
  until test "$FOUND" = true; do
    test ! -L "$BASE" || { echo "$BASE is a link to nothing; left it alone" >&2; exit 1; }
    BASE=$(dirname "$BASE") || exit 1
    FOUND=$(is_dir "$BASE") || exit 1
  done
  BASE=$(cd -P "$BASE" && pwd -P) || exit 1
  is_in() (
    # Treat an invalid physical path as an overlap so the block stops.
    for P in "$@"; do
      case "$P" in /*) ;; *) exit 0 ;; esac
    done
    D=$1
    until test "$D" -ef "$2"; do
      test "$D" != / || exit 1
      D=$(dirname "$D") || exit 0
    done
  )
  for OTHER in "$HOME/.agents/skills" "$HOME/.surf-devkit" ${DSH_AGENTS_HOME:+"$DSH_AGENTS_HOME/skills"}; do
    FOUND=$(is_dir "$OTHER") || exit 1
    test "$FOUND" = true || continue
    OTHER_REAL=$(cd -P "$OTHER" && pwd -P) || { echo "Cannot enter $OTHER" >&2; exit 1; }
    if is_in "$BASE" "$OTHER_REAL" || { test "$DEST_DIR" = true && is_in "$OTHER_REAL" "$BASE"; }; then
      echo "$DEST is $OTHER, is inside it or holds it; left it alone" >&2
      exit 1
    fi
  done
  for SKILL in surf surf-app; do
    test ! -e "$DEST/$SKILL" && test ! -L "$DEST/$SKILL" || { echo "$DEST/$SKILL already exists; left it alone" >&2; exit 1; }
  done
  STAGE=$(mktemp -d "${TMPDIR:-/tmp}/surf-dsh.XXXXXX")
  trap 'rm -rf "$STAGE"' EXIT
  for SKILL in surf surf-app; do
    git -C "$KIT_DIR" archive --format=tar -o "$STAGE/$SKILL.tar" "${TAG_COMMIT}:skills/${SKILL}"
    mkdir "$STAGE/$SKILL"
    tar -xf "$STAGE/$SKILL.tar" -C "$STAGE/$SKILL"
  done
  mkdir -p "$DEST"
  cp -R "$STAGE/surf" "$STAGE/surf-app" "$DEST/"
)
```

The block checks that the clone is at the `v0.1.0` commit with no file
changed, and copies the skill folders from that commit with `git archive`,
not from the working tree, so files Git ignores or edits it was told to
overlook are not copied. It stops without copying anything if either skill
folder already exists, or if `$DSH_HOME/skills` is `~/.agents/skills`,
`~/.surf-devkit` or `$DSH_AGENTS_HOME/skills` (Cursor's copy, the release
folders, and the shared folder DeepSeek Harness may be pointed at), is inside
one of them or holds one. Folders are compared by their identity on disk
(`test -ef`), so a link or a path that differs only in case is caught. The
recommended install (INSTALL.md) does the same from `~/.surf-devkit/<tag>`,
and also updates a copy it finds from an older release.

This is a user-level install. DeepSeek Harness also reads skills from a
project's `.dsh/skills` and `.agents/skills`, and inside that project a
`surf` or `surf-app` there wins over this one. It also reads
`~/.agents/skills`, where Cursor's installer puts the skills; when both hold
`surf` or `surf-app`, the copy in `$DSH_HOME/skills` wins, and neither install
changes the other.

Check: `ls "${DSH_HOME:-$HOME/.dsh}/skills"` lists `surf` and `surf-app`.
Start a new session: the skills are in the agent's skill catalog, and a
message that contains `/surf` or `/surf-app` loads that skill directly.

Remove, with the same check on where `$DSH_HOME/skills` leads:

```bash
(
  set -eu
  DEST="${DSH_HOME:-$HOME/.dsh}/skills"
  is_dir() {
    node -e '
      const p = process.argv[1];
      try { console.log(require("fs").statSync(p).isDirectory()); }
      catch (e) {
        if (e.code === "ENOENT" || e.code === "ENOTDIR") console.log(false);
        else { console.error("Cannot check " + p + " (" + (e.code || e.message) + ")"); process.exitCode = 1; }
      }
    ' -- "$1"
  }
  BASE=$DEST
  DEST_DIR=$(is_dir "$DEST") || exit 1
  FOUND=$DEST_DIR
  until test "$FOUND" = true; do
    test ! -L "$BASE" || { echo "$BASE is a link to nothing; left it alone" >&2; exit 1; }
    BASE=$(dirname "$BASE") || exit 1
    FOUND=$(is_dir "$BASE") || exit 1
  done
  BASE=$(cd -P "$BASE" && pwd -P) || exit 1
  is_in() (
    # Treat an invalid physical path as an overlap so the block stops.
    for P in "$@"; do
      case "$P" in /*) ;; *) exit 0 ;; esac
    done
    D=$1
    until test "$D" -ef "$2"; do
      test "$D" != / || exit 1
      D=$(dirname "$D") || exit 0
    done
  )
  for OTHER in "$HOME/.agents/skills" "$HOME/.surf-devkit" ${DSH_AGENTS_HOME:+"$DSH_AGENTS_HOME/skills"}; do
    FOUND=$(is_dir "$OTHER") || exit 1
    test "$FOUND" = true || continue
    OTHER_REAL=$(cd -P "$OTHER" && pwd -P) || { echo "Cannot enter $OTHER" >&2; exit 1; }
    if is_in "$BASE" "$OTHER_REAL" || { test "$DEST_DIR" = true && is_in "$OTHER_REAL" "$BASE"; }; then
      echo "$DEST is $OTHER, is inside it or holds it; left it alone" >&2
      exit 1
    fi
  done
  rm -rf "$DEST/surf" "$DEST/surf-app"
)
```

Like the Cursor install, this copies only the skill folders: `surf-app` uses
a checkout you name or its own verified clone of `v0.1.0`.

## 3. Where the files land

| Agent | Installed copy | How `surf-app` finds `bin/create-surf-app.mjs` |
|---|---|---|
| Claude Code (GitHub) | `~/.claude/plugins/cache/surf-devkit/surf-devkit/0.1.0/` (whole kit) | Two folders above the skill |
| Claude Code (local checkout) | `~/.claude/plugins/cache/surf-devkit/surf-devkit/0.1.0/` (whole kit), with the checkout recorded as its source (`./surf-devkit` above, or `~/.surf-devkit/<tag>`, one folder per release, with INSTALL.md) | Two folders above the skill |
| Codex | `~/.codex/plugins/cache/surf-devkit/surf-devkit/0.1.0/` (whole kit) | Two folders above the skill |
| Cursor (`skills` installer) | `~/.agents/skills/surf` and `~/.agents/skills/surf-app` (skill folders only) | A checkout you name, or a verified clone of `v0.1.0` |
| DeepSeek Harness | `$DSH_HOME/skills/surf` and `$DSH_HOME/skills/surf-app`, by default `~/.dsh/skills/` (skill folders only) | A checkout you name, or a verified clone of `v0.1.0` |

A Codex install from a local checkout copies the whole checkout folder into
its cache, `.git` included. Install from a clean checkout.

Claude Code also copies a plugin from a local marketplace into its plugin
cache, and records the checkout as the plugin's source folder (`claude plugin
list --json` shows it as `readFromFolder`); `claude plugin update` reads the
new version from that folder. Keep the checkout where it is and unchanged.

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
start a request with both. `surf-app` always verifies this way. If both are
set because your `.env.local` holds a key, the agent stops and asks you; it
does not read that file, change your key, or switch to a run that spends
your credits.

Both skills tell the agent not to retry a 401 (bad key) or a 402 (credits
used up): retrying cannot fix either.

## 5. Try it

Ask your agent:

- "What is the BTC price right now?" (uses `surf`)
- "Build me a local dashboard of BTC and ETH prices." (uses `surf-app`)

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
- Generated apps label their Surf data requests in the `User-Agent` with the
  kit version, the template and the coding agent (`claude-code` or `codex`
  when the kit runs from that agent's plugin folder, `claude-code`, `codex`
  or `dsh` when that agent's own `CLAUDECODE` / `CODEX_THREAD_ID` /
  `CODEX_SANDBOX` / `DSH_SHELL` variable is set (only whether it is set is
  read), `cursor` or `antigravity` when the skill says so, else `unknown`). No request is added
  and no path, key or ID is sent. Run the app with `DO_NOT_TRACK=1` or
  `SURF_TELEMETRY_DISABLED=1` to leave it out. `surf telemetry disable` turns
  off only the Surf CLI's own event reporting, not this label.
- `skills` installer: the commands above set `DISABLE_TELEMETRY=1` and
  `DO_NOT_TRACK=1`.
- `surf feedback` attaches recent conversation turns when run inside Claude
  Code. The `surf` skill only runs it after asking you, and not at all when
  Surf telemetry is disabled.

## 7. Automatic updates

Installs made with [INSTALL.md](../INSTALL.md) update themselves; the manual
installs above do not, though their skills still run the check when INSTALL.md
made the release folder of their version on the same machine. Each time an
agent uses the `surf` or `surf-app` skill, the skill first runs
`node ~/.surf-devkit/<tag>/bin/surf-devkit-update.mjs` from the release folder
it was installed from. There is no background process or scheduled task, and
no host's own auto-update setting is changed.

- **Online at most once a day.** After a successful online check,
  `~/.surf-devkit/.update-check` holds its time and the tag and tag object
  that step 3 verified, nothing else, and there is no online check for 24
  hours. A failed check records nothing, so the next use tries again; if
  GitHub answered but no release passed verification, the record is deleted.
- **Between online checks** the check offers only the release in that record,
  if its folder still holds that tag object and passes the same local checks
  as step 3. That is how a second host gets an update the first host's check
  verified.
- **Needs `gh` signed in.** Without it, or when GitHub cannot be reached, the
  check prints one line, offers only the recorded release, and the agent
  carries on with the installed version.
- **Only verified releases run.** A newer release must be published, not a
  draft or prerelease, immutable and named `vX.Y.Z`. The check then runs step
  3 of the INSTALL.md already installed, which checks the release with
  `gh release verify` and clones it into its own read-only folder,
  `~/.surf-devkit/<new tag>`. The agent then runs step 5 for its host from
  *that* folder's INSTALL.md, never from `main`. Older release folders are
  left as they are.
- **Surf CLI.** After a successful online check, and only when `gh` is signed
  in, the agent runs `surf install` and reports its result by exit status. It
  installs the latest CLI release after checking its checksums and build
  attestation, never downgrades, and does nothing when the CLI is current. If
  it says the build provenance was not verified, the agent tells you and does
  no further update steps. It is skipped unless `gh attestation verify`
  confirms the `surf` on `PATH` is a release build of 1.0.12 or newer; that
  check reads the file and never runs it.
- **Result.** After an update the agent tells you in one sentence; the new
  skills load in a new session (Claude Code: or `/reload-plugins`). If a step
  fails or you decline it, the agent says so and continues with the current
  version.

To turn automatic updates off, set `SURF_DEVKIT_AUTO_UPDATE=0` in the
environment your agent runs in. The check then does nothing: no network and
no writes.
