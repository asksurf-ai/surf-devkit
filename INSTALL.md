# Install the Surf Dev Kit (runbook for coding agents)

The user asked you, a coding agent, to install and verify the Surf Dev Kit for
yourself. Work through this file in order, and answer them in the language they wrote in.

The kit gives you two skills: `surf` (live crypto and US-equity data through
the Surf CLI) and `surf-devkit` (builds a local Next.js app on that data). This
file lives on `main`, but it installs only the latest **published, immutable**
release (cryptographically verified when `gh` is signed in, or checked over
HTTPS without signature verification when it is not), never `main` or another
branch. Running it again later updates only recognized installs.

## Rules

- Run each block as-is in one shell call (bash or zsh). Every block stops at
  its first failing step and exits non-zero.
- If a block fails, stop. Do not retry another way, fall back to another
  version or source, or run later blocks.
- Never use `sudo`, sign in to anything, read or print keys or tokens, write
  in the user's project, change settings, call the Surf API, or enable,
  disable, remove or downgrade anything this runbook did not install. Steps 2–4
  run `gh auth token --hostname github.com > /dev/null 2>&1` only to check that
  a login exists, and its output is discarded. If your sandbox blocks network
  access or writes under the home folder, ask the user to approve that one
  block.
- What a run that stops can leave behind:
  - the release folder from step 3: it does nothing while no host points at it;
  - the Surf CLI from step 4, and any edit its installer made to a shell
    startup file (step 4 prints a `Changed:` line for each);
  - in step 5, any verified replacements, backups and registry entries
    listed in the report. Rerunning step 5 can repair an interruption.

## 1. Identify your agent

Use your own agent name to look up your user-level skills folder in step 5.
Never install into the current project.

## 2. Check the prerequisites

The GitHub CLI (`gh`) is optional. When `gh` is installed and signed in, steps
3 and 4 run in **signed mode** and verify release signatures and CLI build
attestations cryptographically. When `gh` is missing or signed out, they run
in **anonymous mode** over HTTPS against GitHub's public API without signature
verification.

```bash
(
  set +x
  set -eu
  for TOOL in git node npm curl; do
    command -v "$TOOL" > /dev/null || { echo "Missing $TOOL: ask the user to install it" >&2; exit 1; }
  done
  node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 18)) { console.error("Node " + process.versions.node + " is older than 22.18"); process.exit(1); }'
  if command -v gh > /dev/null 2>&1 && gh auth token --hostname github.com > /dev/null 2>&1; then
    gh auth status --hostname github.com > /dev/null 2>&1 || { echo "gh auth status failed: check network or ask the user to run gh auth login" >&2; exit 1; }
  else
    echo "Unsigned: releases are checked against GitHub over HTTPS without signature verification. To get signature checks, install gh and run gh auth login, then run this again."
  fi
  echo "Prerequisites OK"
)
```

## 3. Find, verify and fetch the latest release

Nothing is written until the release is verified. Each release gets its own
folder, `~/.surf-devkit/<tag>` (for example `~/.surf-devkit/v0.1.0`), checked
out at that tag; step 5 copies skills from it. Once a release folder exists,
this runbook never changes or deletes it, older ones included, and it stays
even if a later step stops.

```bash
(
  set +x
  set -eu
  REPO=asksurf-ai/surf-devkit
  URL="https://github.com/$REPO.git"
  MODE=unsigned
  if command -v gh > /dev/null 2>&1 && gh auth token --hostname github.com > /dev/null 2>&1; then
    MODE=signed
  fi
  if [ "$MODE" = signed ]; then
    gh auth status --hostname github.com > /dev/null 2>&1 || { echo "gh auth status failed: check network or ask the user to run gh auth login" >&2; exit 1; }
    VERSION=$(gh api "repos/$REPO/releases/latest" --jq 'select(.draft == false and .prerelease == false and .immutable == true) | .tag_name')
    node -e 'process.exit(/^v\d+\.\d+\.\d+$/.test(process.argv[1]) ? 0 : 1)' "$VERSION" ||
      { echo "No published, immutable vX.Y.Z release of $REPO" >&2; exit 1; }
    SIGNED=$(gh release verify "$VERSION" --repo "$REPO" --format json -q '.verificationResult.statement.subject[0].digest.sha1')
    node -e 'process.exit(/^[0-9a-f]{40}$/.test(process.argv[1]) ? 0 : 1)' "$SIGNED" ||
      { echo "gh release verify returned no object id" >&2; exit 1; }
  else
    LATEST_RAW=$(curl -sS --connect-timeout 10 --max-time 60 -H 'Accept: application/vnd.github+json' -w '\n%{http_code}' "https://api.github.com/repos/$REPO/releases/latest") ||
      { echo "GitHub API request failed: try again later, or install gh and run gh auth login" >&2; exit 1; }
    VERSION=$(printf '%s' "$LATEST_RAW" | node -e 'const raw = require("fs").readFileSync(0, "utf8"), i = raw.lastIndexOf("\n"), code = Number(raw.slice(i + 1).trim()); if (code === 403 || code === 429) { console.error("GitHub API refused the anonymous request (HTTP " + code + "): try again later, or install gh and run gh auth login"); process.exit(1); } if (code === 404) { console.error("No published, immutable vX.Y.Z release of " + process.argv[1]); process.exit(1); } if (code !== 200) { console.error("GitHub API request failed (HTTP " + code + "): try again later, or install gh and run gh auth login"); process.exit(1); } let r; try { r = JSON.parse(raw.slice(0, i)); } catch { console.error("Invalid JSON from GitHub API"); process.exit(1); } if (r && r.draft === false && r.prerelease === false && r.immutable === true && typeof r.tag_name === "string" && /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(r.tag_name)) { console.log(r.tag_name); } else { console.error("No published, immutable vX.Y.Z release of " + process.argv[1]); process.exit(1); }' "$REPO")
    REF_RAW=$(curl -sS --connect-timeout 10 --max-time 60 -H 'Accept: application/vnd.github+json' -w '\n%{http_code}' "https://api.github.com/repos/$REPO/git/ref/tags/$VERSION") ||
      { echo "GitHub API request failed: try again later, or install gh and run gh auth login" >&2; exit 1; }
    SIGNED=$(printf '%s' "$REF_RAW" | node -e 'const raw = require("fs").readFileSync(0, "utf8"), i = raw.lastIndexOf("\n"), code = Number(raw.slice(i + 1).trim()); if (code === 403 || code === 429) { console.error("GitHub API refused the anonymous request (HTTP " + code + "): try again later, or install gh and run gh auth login"); process.exit(1); } if (code === 404) { console.error("Tag " + process.argv[1] + " was not found on GitHub"); process.exit(1); } if (code !== 200) { console.error("GitHub API request failed (HTTP " + code + "): try again later, or install gh and run gh auth login"); process.exit(1); } let r; try { r = JSON.parse(raw.slice(0, i)); } catch { console.error("Invalid JSON from GitHub API"); process.exit(1); } const sha = r && r.object && r.object.sha; if (typeof sha === "string" && /^[0-9a-f]{40}$/.test(sha)) { console.log(sha); } else { console.error("GitHub API returned no tag object id"); process.exit(1); }' "$VERSION")
  fi
  ROOT="$HOME/.surf-devkit"
  KIT="$ROOT/$VERSION"
  if [ -e "$KIT" ] || [ -L "$KIT" ]; then
    ORIGIN=$(git -C "$KIT" config --get remote.origin.url) || ORIGIN=
    TAG_OBJECT=$(git -C "$KIT" rev-parse -q --verify "refs/tags/$VERSION") || TAG_OBJECT=
    TAG_COMMIT=$(git -C "$KIT" rev-parse -q --verify "refs/tags/$VERSION^{commit}") || TAG_COMMIT=
    HEAD_COMMIT=$(git -C "$KIT" rev-parse -q --verify HEAD) || HEAD_COMMIT=
    CHANGES=$(git -C "$KIT" status --porcelain) || CHANGES=unknown
    if [ "$ORIGIN" != "$URL" ] || [ "$TAG_OBJECT" != "$SIGNED" ] || [ -z "$HEAD_COMMIT" ] || [ "$HEAD_COMMIT" != "$TAG_COMMIT" ] || [ -n "$CHANGES" ]; then
      echo "$KIT is not exactly the $MODE $VERSION release; left it alone" >&2; exit 1
    fi
  else
    mkdir -p "$ROOT"
    NEW=$(mktemp -d "$ROOT/.new.XXXXXX")
    trap 'rm -rf "$NEW"; rmdir "$ROOT" 2> /dev/null || :' EXIT
    git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$VERSION" "$URL" "$NEW/kit"
    TAG_OBJECT=$(git -C "$NEW/kit" rev-parse "refs/tags/$VERSION")
    test "$TAG_OBJECT" = "$SIGNED" || { echo "Tag $VERSION is not the $MODE release" >&2; exit 1; }
    mv "$NEW/kit" "$KIT"
  fi
  echo "Surf Dev Kit $VERSION verified ($MODE) at $KIT"
)
```

Remember the tag it printed (for example `v0.1.0`). In steps 4 and 5, replace
`__TAG__` with exactly that tag. Do not look it up again.

## 4. Install the Surf CLI

The CLI has its own pinned version. What counts is the `surf` that runs when
the user or an agent types `surf`: the one first on `PATH`. Surf CLI builds
before 1.0.12 came from a download host that is no longer trusted, so the block
never runs a `surf` it finds to learn its version. In signed mode it asks
`gh attestation verify` whether that file was built by the surf-cli release
workflow from a `vX.Y.Z` tag; in anonymous mode it checks the same attestation
over GitHub's public API without signature verification, and takes the version
from that tag.

- If that `surf` is a verified build of 1.0.12 or newer, it is kept.
- If it is not, and it is `~/.local/bin/surf`, 1.0.12 is installed in its
  place.
- If it is not, and it lives anywhere else, the block stops without running
  it: installing into `~/.local/bin` would not change which `surf` runs. The
  user removes it or moves it later on `PATH`, then runs this step again.
- If no `surf` is on `PATH`, the CLI is installed into `~/.local/bin` (unless
  a verified build of 1.0.12 or newer is already there), and the block prints
  a `PATH:` line: this shell cannot find `surf`, so the user checks in a new
  terminal.
- A CLI it installs is checked the same way before the block reports it.

The CLI's own installer may add `~/.local/bin` to a shell startup file. The
block compares `~/.zshrc`, `~/.bashrc` and fish's `config.fish` byte for byte
before and after it runs, and prints a `Changed:` line for each file it
edited, even when a later check fails. When `gh` is not signed in, replace
`__TAG__` with the tag printed by step 3; the CLI's own installer also prints
`build provenance not verified`, which you must pass on to the user.

```bash
(
  set +x
  set -eu
  export SURF_TELEMETRY_DISABLED=1
  CLI_VERSION=v1.0.12
  BIN="$HOME/.local/bin"
  SURF="$BIN/surf"
  MODE=unsigned
  if command -v gh > /dev/null 2>&1 && gh auth token --hostname github.com > /dev/null 2>&1; then
    MODE=signed
  fi
  if [ "$MODE" = signed ]; then
    gh auth status --hostname github.com > /dev/null 2>&1 || { echo "gh auth status failed: check network or ask the user to run gh auth login" >&2; exit 1; }
  else
    TAG="__TAG__"
    if [ "$TAG" = '__''TAG__' ]; then
      echo "Replace __TAG__ in step 4 with the exact tag printed by step 3." >&2; exit 1
    fi
    HELPER="$HOME/.surf-devkit/$TAG/bin/github.mjs"
    test -f "$HELPER" || { echo "Release $TAG does not support unsigned CLI verification yet: install gh and run gh auth login, or wait for the new release." >&2; exit 1; }
    echo "Unsigned: checking Surf CLI against GitHub attestations over HTTPS without signature verification."
  fi
  # Prints X.Y.Z when the file $1 has a build attestation from the surf-cli
  # release workflow at tag vX.Y.Z, 1.0.12 or newer. It only reads the file.
  attested_version() {
    if [ "$MODE" = signed ]; then
      OUT=$(gh attestation verify "$1" --repo asksurf-ai/surf-cli --signer-workflow asksurf-ai/surf-cli/.github/workflows/release.yml --deny-self-hosted-runners --format json 2> /dev/null) || return 1
      printf '%s' "$OUT" | node -e 'let refs; try { refs = JSON.parse(require("fs").readFileSync(0, "utf8")).map((a) => a.verificationResult.signature.certificate.sourceRepositoryRef); } catch { process.exit(1); } if (typeof refs[0] !== "string" || refs.some((r) => r !== refs[0])) process.exit(1); const m = /^refs\/tags\/v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(refs[0]); if (!m) process.exit(1); const [a, b, c] = m.slice(1).map(Number); if (a < 1 || (a === 1 && b === 0 && c < 12)) process.exit(1); console.log(m.slice(1).join("."));'
    else
      node "$HELPER" cli-attest "$1"
    fi
  }
  check_cli() {
    RC=0
    OUT=$(attested_version "$1") || RC=$?
    if [ "$RC" -eq 2 ]; then exit 1; fi
    if [ "$RC" -eq 0 ]; then HAVE="$OUT"; else HAVE=; fi
  }
  # A checksum of a startup file under HOME, or "none" when there is none.
  rc_sum() { if [ -e "$HOME/$1" ]; then cksum < "$HOME/$1"; else echo none; fi; }
  HAVE=
  ON_PATH=$(command -v surf || :)
  if [ -n "$ON_PATH" ]; then
    check_cli "$ON_PATH"
    if [ -z "$HAVE" ] && ! [ "$ON_PATH" -ef "$SURF" ]; then
      echo "$ON_PATH comes first on PATH and is not a verified Surf CLI build of 1.0.12 or newer, so it was not run: ask the user to remove it or move it later on PATH, then run this step again." >&2; exit 1
    fi
  elif [ -e "$SURF" ] || [ -L "$SURF" ]; then
    check_cli "$SURF"
  fi
  if [ -z "$HAVE" ]; then
    DIR=$(mktemp -d)
    trap 'rm -rf "$DIR"' EXIT
    cd "$DIR"
    curl -fsSLO "https://github.com/asksurf-ai/surf-cli/releases/download/$CLI_VERSION/install.sh"
    if [ "$MODE" = signed ]; then
      gh attestation verify install.sh --repo asksurf-ai/surf-cli --signer-workflow asksurf-ai/surf-cli/.github/workflows/release.yml --source-ref "refs/tags/$CLI_VERSION" --deny-self-hosted-runners
    else
      node "$HELPER" cli-attest install.sh --source-ref "refs/tags/$CLI_VERSION" > /dev/null
    fi
    ZSHRC=$(rc_sum .zshrc) BASHRC=$(rc_sum .bashrc) FISHRC=$(rc_sum .config/fish/config.fish)
    STATUS=0
    sh install.sh "$CLI_VERSION" || STATUS=$?
    test "$(rc_sum .zshrc)" = "$ZSHRC" || echo "Changed: the Surf CLI installer edited ~/.zshrc"
    test "$(rc_sum .bashrc)" = "$BASHRC" || echo "Changed: the Surf CLI installer edited ~/.bashrc"
    test "$(rc_sum .config/fish/config.fish)" = "$FISHRC" || echo "Changed: the Surf CLI installer edited ~/.config/fish/config.fish"
    test "$STATUS" = 0 || { echo "The Surf CLI installer failed" >&2; exit 1; }
    check_cli "$SURF"
    test -n "$HAVE" || { echo "The installed $SURF is not a verified Surf CLI build of 1.0.12 or newer" >&2; exit 1; }
    test "$HAVE" = 1.0.12 || { echo "Expected Surf CLI 1.0.12 at $SURF, got $HAVE" >&2; exit 1; }
  fi
  # Check the surf that runs in this shell, again by its attestation.
  ON_PATH=$(command -v surf || :)
  if [ -n "$ON_PATH" ]; then
    check_cli "$ON_PATH"
    test -n "$HAVE" || { echo "surf on PATH ($ON_PATH) is not a verified Surf CLI build of 1.0.12 or newer" >&2; exit 1; }
    echo "Surf CLI $HAVE at $ON_PATH"
  else
    echo "Surf CLI $HAVE installed at ~/.local/bin/surf"
    echo "PATH: ~/.local/bin is not on PATH in this shell, so surf is not found here. Open a new terminal and run surf --version; if it is not found, add ~/.local/bin to PATH in your shell's startup file."
  fi
)
```

## 5. Install the skills

Use the user folder below. For an unlisted agent, use the user-level skill
folder you know it loads. If unsure, ask the user once. Replace `__TAG__`
with the exact tag printed by step 3 and `__DIR__` with the absolute folder
path. Use `$HOME` for `~` inside double quotes. Keep the quotes.

| Agent | User skills folder |
| --- | --- |
| Claude Code | `~/.claude/skills` |
| Codex, Cursor, Kimi Code CLI, Cline, Warp, Zed, Pi, DeepSeek Harness, Dexto, fx, Loaf, Sarvam Code | `~/.agents/skills` |
| Antigravity, Antigravity CLI | `~/.gemini/config/skills` |
| CodeBuddy | `~/.codebuddy/skills` |
| Trae | `~/.trae/skills` |
| Trae CN | `~/.trae-cn/skills` |
| Qoder | `~/.qoder/skills` |
| Qoder CN | `~/.qoder-cn/skills` |
| Qwen Code | `~/.qwen/skills` |
| iFlow CLI | `~/.iflow/skills` |
| Lingma | `~/.lingma/skills` |
| MiniMax Code | `~/.minimax/skills` |
| WorkBuddy | `~/.workbuddy/skills` (third-party sources, unverified) |
| Gemini CLI | `~/.gemini/skills` |
| GitHub Copilot | `~/.copilot/skills` |
| Windsurf | `~/.codeium/windsurf/skills` |
| OpenCode | `~/.config/opencode/skills` |
| OpenClaw | `~/.openclaw/skills` |

Based on the directory table in `skills@1.10.1` with the shared path for
Cursor and DeepSeek Harness. The latter also reads `$DSH_HOME/skills` first.
The installer migrates earlier copies there too.

```bash
node "$HOME/.surf-devkit/__TAG__/bin/install-skills.mjs" --dir "__DIR__"
```

The same command migrates v0.1.x. It verifies the replacements before
removing matching local plugins or old `surf-app` copies. It leaves edited,
unrecognized and newer skills alone. It records directories for future
updates. A new session loads the skills.

Exit 0 includes harmless skips, such as an absent plugin command or an
existing user-managed `surf`. Report retained plugins, edits and backups.
Nonzero means an incomplete install or cleanup. Do not remove anything
manually. If the verified release lacks this installer, stop and report
that the new release is pending.

## 6. Answer the user

In one or two sentences, give the kit version, agent and skill status.
Mention anything retained, especially if the user's existing `surf` will
handle data queries. Ask them to start a new session after changes.
If stopped, name the step, reason and any backup paths. Include files
listed on `Changed:` lines and pass on any `Unsigned:` notices and `PATH:`
advice from steps 2–4. Never paste raw logs or credentials.
