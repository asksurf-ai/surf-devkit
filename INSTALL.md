# Install the Surf Dev Kit (runbook for coding agents)

The user asked you, a coding agent, to install and verify the Surf Dev Kit for
yourself. Work through this file in order, and answer them in the language they wrote in.

The kit gives you two skills: `surf` (live crypto and US-equity data through
the Surf CLI) and `surf-devkit` (builds a local Next.js app on that data). This
file lives on `main`, but it installs only the latest **published, signed,
immutable** release, never `main` or another branch. Running it again later
updates only recognized installs.

## Rules

- Run each block as-is in one shell call (bash or zsh). Every block stops at
  its first failing step and exits non-zero.
- If a block fails, stop. Do not retry another way, fall back to another
  version or source, or run later blocks.
- Never use `sudo`, sign in to anything, read or print keys or tokens, write
  in the user's project, change settings, call the Surf API, or enable,
  disable, remove or downgrade anything this runbook did not install. If your
  sandbox blocks network access or writes under the home folder, ask the user
  to approve that one block.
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

```bash
(
  set +x
  set -eu
  for TOOL in git gh node npm curl; do
    command -v "$TOOL" > /dev/null || { echo "Missing $TOOL: ask the user to install it" >&2; exit 1; }
  done
  gh auth status > /dev/null 2>&1 || { echo "gh is not signed in: ask the user to run gh auth login" >&2; exit 1; }
  node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 18)) { console.error("Node " + process.versions.node + " is older than 22.18"); process.exit(1); }'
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
  VERSION=$(gh api "repos/$REPO/releases/latest" --jq 'select(.draft == false and .prerelease == false and .immutable == true) | .tag_name')
  node -e 'process.exit(/^v\d+\.\d+\.\d+$/.test(process.argv[1]) ? 0 : 1)' "$VERSION" ||
    { echo "No published, immutable vX.Y.Z release of $REPO" >&2; exit 1; }
  SIGNED=$(gh release verify "$VERSION" --repo "$REPO" --format json -q '.verificationResult.statement.subject[0].digest.sha1')
  node -e 'process.exit(/^[0-9a-f]{40}$/.test(process.argv[1]) ? 0 : 1)' "$SIGNED" ||
    { echo "gh release verify returned no object id" >&2; exit 1; }
  ROOT="$HOME/.surf-devkit"
  KIT="$ROOT/$VERSION"
  if [ -e "$KIT" ] || [ -L "$KIT" ]; then
    ORIGIN=$(git -C "$KIT" config --get remote.origin.url) || ORIGIN=
    TAG_OBJECT=$(git -C "$KIT" rev-parse -q --verify "refs/tags/$VERSION") || TAG_OBJECT=
    TAG_COMMIT=$(git -C "$KIT" rev-parse -q --verify "refs/tags/$VERSION^{commit}") || TAG_COMMIT=
    HEAD_COMMIT=$(git -C "$KIT" rev-parse -q --verify HEAD) || HEAD_COMMIT=
    CHANGES=$(git -C "$KIT" status --porcelain) || CHANGES=unknown
    if [ "$ORIGIN" != "$URL" ] || [ "$TAG_OBJECT" != "$SIGNED" ] || [ -z "$HEAD_COMMIT" ] || [ "$HEAD_COMMIT" != "$TAG_COMMIT" ] || [ -n "$CHANGES" ]; then
      echo "$KIT is not exactly the signed $VERSION release; left it alone" >&2; exit 1
    fi
  else
    mkdir -p "$ROOT"
    NEW=$(mktemp -d "$ROOT/.new.XXXXXX")
    trap 'rm -rf "$NEW"; rmdir "$ROOT" 2> /dev/null || :' EXIT
    git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$VERSION" "$URL" "$NEW/kit"
    TAG_OBJECT=$(git -C "$NEW/kit" rev-parse "refs/tags/$VERSION")
    test "$TAG_OBJECT" = "$SIGNED" || { echo "Tag $VERSION is not the signed release" >&2; exit 1; }
    mv "$NEW/kit" "$KIT"
  fi
  echo "Surf Dev Kit $VERSION verified at $KIT"
)
```

Remember the tag it printed (for example `v0.1.0`). In step 5, replace
`__TAG__` with exactly that tag. Do not look it up again.

## 4. Install the Surf CLI

The CLI has its own pinned, signed version. What counts is the `surf` that
runs when the user or an agent types `surf`: the one first on `PATH`. Surf CLI
builds before 1.0.12 came from a download host that is no longer trusted, so
the block never runs a `surf` it finds to learn its version. It asks
`gh attestation verify` whether that file was built by the surf-cli release
workflow from a `vX.Y.Z` tag, and takes the version from that tag.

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
edited, even when a later check fails.

```bash
(
  set +x
  set -eu
  export SURF_TELEMETRY_DISABLED=1
  CLI_VERSION=v1.0.12
  BIN="$HOME/.local/bin"
  SURF="$BIN/surf"
  # Prints X.Y.Z when the file $1 has a build attestation from the surf-cli
  # release workflow at tag vX.Y.Z, 1.0.12 or newer. It only reads the file.
  attested_version() {
    OUT=$(gh attestation verify "$1" --repo asksurf-ai/surf-cli --signer-workflow asksurf-ai/surf-cli/.github/workflows/release.yml --deny-self-hosted-runners --format json 2> /dev/null) || return 1
    printf '%s' "$OUT" | node -e 'let refs; try { refs = JSON.parse(require("fs").readFileSync(0, "utf8")).map((a) => a.verificationResult.signature.certificate.sourceRepositoryRef); } catch { process.exit(1); } if (typeof refs[0] !== "string" || refs.some((r) => r !== refs[0])) process.exit(1); const m = /^refs\/tags\/v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(refs[0]); if (!m) process.exit(1); const [a, b, c] = m.slice(1).map(Number); if (a < 1 || (a === 1 && b === 0 && c < 12)) process.exit(1); console.log(m.slice(1).join("."));'
  }
  # A checksum of a startup file under HOME, or "none" when there is none.
  rc_sum() { if [ -e "$HOME/$1" ]; then cksum < "$HOME/$1"; else echo none; fi; }
  HAVE=
  ON_PATH=$(command -v surf || :)
  if [ -n "$ON_PATH" ]; then
    if ! HAVE=$(attested_version "$ON_PATH") && ! [ "$ON_PATH" -ef "$SURF" ]; then
      echo "$ON_PATH comes first on PATH and is not a verified Surf CLI build of 1.0.12 or newer, so it was not run: ask the user to remove it or move it later on PATH, then run this step again." >&2; exit 1
    fi
  elif [ -e "$SURF" ] || [ -L "$SURF" ]; then
    HAVE=$(attested_version "$SURF") || HAVE=
  fi
  if [ -z "$HAVE" ]; then
    DIR=$(mktemp -d)
    trap 'rm -rf "$DIR"' EXIT
    cd "$DIR"
    curl -fsSLO "https://github.com/asksurf-ai/surf-cli/releases/download/$CLI_VERSION/install.sh"
    gh attestation verify install.sh --repo asksurf-ai/surf-cli --signer-workflow asksurf-ai/surf-cli/.github/workflows/release.yml --source-ref "refs/tags/$CLI_VERSION" --deny-self-hosted-runners
    ZSHRC=$(rc_sum .zshrc) BASHRC=$(rc_sum .bashrc) FISHRC=$(rc_sum .config/fish/config.fish)
    STATUS=0
    sh install.sh "$CLI_VERSION" || STATUS=$?
    test "$(rc_sum .zshrc)" = "$ZSHRC" || echo "Changed: the Surf CLI installer edited ~/.zshrc"
    test "$(rc_sum .bashrc)" = "$BASHRC" || echo "Changed: the Surf CLI installer edited ~/.bashrc"
    test "$(rc_sum .config/fish/config.fish)" = "$FISHRC" || echo "Changed: the Surf CLI installer edited ~/.config/fish/config.fish"
    test "$STATUS" = 0 || { echo "The Surf CLI installer failed" >&2; exit 1; }
    HAVE=$(attested_version "$SURF") || { echo "The installed $SURF is not a verified Surf CLI build of 1.0.12 or newer" >&2; exit 1; }
    test "$HAVE" = 1.0.12 || { echo "Expected Surf CLI 1.0.12 at $SURF, got $HAVE" >&2; exit 1; }
  fi
  # Check the surf that runs in this shell, again by its attestation.
  ON_PATH=$(command -v surf || :)
  if [ -n "$ON_PATH" ]; then
    CALLED=$(attested_version "$ON_PATH") || { echo "surf on PATH ($ON_PATH) is not a verified Surf CLI build of 1.0.12 or newer" >&2; exit 1; }
    echo "Surf CLI $CALLED at $ON_PATH"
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
listed on `Changed:` lines and pass on any `PATH:` advice from step 4.
Never paste raw logs or credentials.
