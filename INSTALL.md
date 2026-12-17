# Install the Surf Dev Kit (runbook for coding agents)

The user asked you, a coding agent, to install and verify the Surf Dev Kit for
yourself. Work through this file top to bottom without asking them to choose
anything, and answer them in the language they wrote in.

The kit gives you two skills: `surf` (live crypto and US-equity data through
the Surf CLI) and `surf-app` (builds a local Next.js app on that data). This
file lives on `main`, but it installs only the latest **published, signed,
immutable** release, never `main` or another branch. Running it again later
updates only installs this runbook made.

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
  - in step 5, if a check, a listing or the first command that changes the
    host's marketplace fails, the block says nothing was changed; if a later
    command fails or leaves the plugin at another version, it tries to point
    the host back at the folder it used before, or to remove the marketplace
    entry it added, and says whether that worked; if only Claude Code's final
    skills check fails, the new version stays installed and the block says
    so; if the Cursor or Antigravity installer fails, one skill may be new
    and the other old; if the DeepSeek Harness block stops while it swaps
    the skill folders, it says for each skill whether it now has the new
    copy, and where it kept an old copy it could not put back or that
    changed while it ran. Running that step again fixes the install; it does
    not delete the copies it kept, which are the user's to delete.

## 1. Pick your host

You are one of: Claude Code, Codex, Cursor, Antigravity, DeepSeek Harness
(dsh). DeepSeek Harness sets `DSH_SHELL=1` in the environment of every shell
command it runs. Use the section for the agent you are; ask the user only if
you cannot tell.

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
out at that tag; step 5 points your host at it. Once a release folder exists,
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

## 5. Install the skills for your host

Run only the block for your host. Each one first checks, read-only, what is
installed:

- the same version, unchanged: nothing to do;
- an older version this runbook installed from a `~/.surf-devkit/<tag>`
  folder: updated to the release from step 3 with the host's own commands
  (DeepSeek Harness has none: the block copies the skill folders);
- anything else (another source, a version newer than the latest release,
  disabled, or files that differ from the release they came from, checked in
  Codex's plugin cache and in Cursor's, Antigravity's and DeepSeek Harness's
  skill folders): left as it is, and the block says why.

If a check, a listing or the first command that changes the marketplace
fails, nothing is changed. If a later command fails or leaves the plugin at
another version, the block tries to restore the previous marketplace or
remove the entry it added, and says whether that worked; Claude Code's final
skills check only reports. An upgrade never touches older release folders.
Hosts never update the kit on their own; the skills check when they are used.

### Claude Code

```bash
(
  set +x
  set -eu
  VERSION=__TAG__
  node -e 'process.exit(/^v\d+\.\d+\.\d+$/.test(process.argv[1]) ? 0 : 1)' "$VERSION" || { echo "Replace __TAG__ with the tag from step 3" >&2; exit 1; }
  KIT="$HOME/.surf-devkit/$VERSION"
  ID=surf-devkit@surf-devkit
  PINNED=$(git -C "$KIT" rev-parse -q --verify "refs/tags/$VERSION^{commit}") || { echo "$KIT has no verified $VERSION: run step 3 again" >&2; exit 1; }
  HEAD_COMMIT=$(git -C "$KIT" rev-parse HEAD)
  CHANGES=$(git -C "$KIT" status --porcelain)
  test "$HEAD_COMMIT" = "$PINNED" && test -z "$CHANGES" || { echo "$KIT is not exactly the $VERSION release; left it alone" >&2; exit 1; }
  command -v claude > /dev/null || { echo "The claude command is not on PATH" >&2; exit 1; }
  STATE_JS='
    const fs = require("fs"), path = require("path");
    const [want, kit] = process.argv.slice(1);
    const stop = (message) => { console.error(message + " Left it alone."); process.exit(1); };
    const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
    const compare = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
    // A release folder made by step 3, for any release.
    const ours = (p) => path.dirname(real(p)) === real(path.dirname(kit)) && /^v\d+\.\d+\.\d+$/.test(path.basename(real(p)));
    const market = JSON.parse(process.env.MARKETS).find((m) => m.name === "surf-devkit");
    const rows = JSON.parse(process.env.PLUGINS).filter((p) => p.id === "surf-devkit@surf-devkit");
    if (market && !(market.source === "directory" && ours(market.path))) stop("Claude Code has a surf-devkit marketplace from another source.");
    if (rows.length === 0) { console.log("add"); process.exit(0); }
    const plugin = rows[0];
    if (rows.length > 1 || plugin.scope !== "user") stop("surf-devkit is installed more than once or not for the user.");
    if (!market) stop("surf-devkit came from another source.");
    if (plugin.enabled !== true) stop("surf-devkit is installed but disabled.");
    for (const version of [plugin.version, plugin.folderVersion || plugin.version]) {
      if (!/^\d+\.\d+\.\d+$/.test(version)) stop("surf-devkit has a version that is not X.Y.Z.");
      if (compare(version, want) > 0) stop("surf-devkit " + version + " is newer than the latest release " + want + ".");
    }
    const current = compare(plugin.version, want) === 0 && real(market.path) === real(kit);
    console.log((current ? "current " : "update ") + plugin.version);
  '
  state() {
    PLUGINS=$(claude plugin list --json) || return 1
    MARKETS=$(claude plugin marketplace list --json) || return 1
    STATE=$(PLUGINS="$PLUGINS" MARKETS="$MARKETS" node -e "$STATE_JS" "${VERSION#v}" "$KIT") || return 1
  }
  state || { echo "Nothing was changed." >&2; exit 1; }
  BEFORE=$STATE
  WAS=$(MARKETS="$MARKETS" node -p 'JSON.parse(process.env.MARKETS).find((m) => m.name === "surf-devkit")?.path ?? ""')
  undo() {
    echo "$1" >&2
    if [ -z "$WAS" ]; then
      if claude plugin marketplace remove surf-devkit > /dev/null; then echo "Removed the surf-devkit marketplace this block added." >&2
      else echo "Could not remove the surf-devkit marketplace this block added: run this step again." >&2; fi
    elif claude plugin marketplace add "$WAS" > /dev/null; then echo "Pointed the surf-devkit marketplace back at $WAS." >&2
    else echo "Could not point the surf-devkit marketplace back at $WAS: run this step again." >&2
    fi
    exit 1
  }
  case "$BEFORE" in
    current*) ;;
    *)
      claude plugin marketplace add "$KIT" || { echo "claude plugin marketplace add failed; nothing was changed." >&2; exit 1; }
      if [ "$BEFORE" = add ]; then STEP=install; else STEP=update; fi
      claude plugin "$STEP" "$ID" || undo "claude plugin $STEP failed."
      state || undo "Could not check surf-devkit after claude plugin $STEP."
      case "$STATE" in current*) ;; *) undo "surf-devkit is not at $VERSION after claude plugin $STEP." ;; esac ;;
  esac
  DETAILS=$(claude plugin details "$ID") || DETAILS=
  printf '%s\n' "$DETAILS" | grep -Eq 'Skills[[:space:]]+[(]2[)][[:space:]]+surf, surf-app' || { echo "surf-devkit $VERSION is installed, but Claude Code does not list its surf and surf-app skills" >&2; exit 1; }
  echo "Claude Code: was ${BEFORE%% *}, now ${STATE#* } enabled with skills surf and surf-app"
)
```

### Codex

```bash
(
  set +x
  set -eu
  VERSION=__TAG__
  node -e 'process.exit(/^v\d+\.\d+\.\d+$/.test(process.argv[1]) ? 0 : 1)' "$VERSION" || { echo "Replace __TAG__ with the tag from step 3" >&2; exit 1; }
  KIT="$HOME/.surf-devkit/$VERSION"
  ID=surf-devkit@surf-devkit
  PINNED=$(git -C "$KIT" rev-parse -q --verify "refs/tags/$VERSION^{commit}") || { echo "$KIT has no verified $VERSION: run step 3 again" >&2; exit 1; }
  HEAD_COMMIT=$(git -C "$KIT" rev-parse HEAD)
  CHANGES=$(git -C "$KIT" status --porcelain)
  test "$HEAD_COMMIT" = "$PINNED" && test -z "$CHANGES" || { echo "$KIT is not exactly the $VERSION release; left it alone" >&2; exit 1; }
  command -v codex > /dev/null || { echo "The codex command is not on PATH" >&2; exit 1; }
  CACHE="${CODEX_HOME:-$HOME/.codex}/plugins/cache/surf-devkit/surf-devkit"
  STATE_JS='
    const fs = require("fs"), path = require("path"), crypto = require("crypto"), { execFileSync } = require("child_process");
    const [want, kit, cache] = process.argv.slice(1);
    const stop = (message) => { console.error(message + " Left it alone."); process.exit(1); };
    const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
    const compare = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
    // A release folder made by step 3, for any release.
    const ours = (p) => path.dirname(real(p)) === real(path.dirname(kit)) && /^v\d+\.\d+\.\d+$/.test(path.basename(real(p)));
    // Every file under dir but a top-level .git, relative to dir.
    const files = (dir, prefix = "") => fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => prefix || e.name !== ".git")
      .flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), prefix + e.name + "/") : [prefix + e.name]));
    const blob = (file) => { const data = fs.readFileSync(file); return crypto.createHash("sha1").update("blob " + data.length + "\0").update(data).digest("hex"); };
    // Stops unless target holds exactly the files of release v<version>, as kept in its release folder.
    const checkAsReleased = (target, version) => {
      const repo = path.join(path.dirname(kit), "v" + version);
      let listing;
      try { listing = execFileSync("git", ["-C", repo, "ls-tree", "-r", "-z", "refs/tags/v" + version + "^{tree}"], { stdio: ["ignore", "pipe", "ignore"] }).toString(); }
      catch { stop("Cannot check " + target + ": " + repo + " does not hold the v" + version + " release."); }
      const released = new Map(listing.split("\0").filter(Boolean).map((line) => [line.slice(line.indexOf("\t") + 1), line.split(" ")[2].split("\t")[0]]));
      let local = null;
      try { local = files(target); } catch {}
      if (!local || local.length !== released.size || !local.every((f) => released.get(f) === blob(path.join(target, f)))) stop(target + " differs from the v" + version + " release.");
    };
    const market = JSON.parse(process.env.MARKETS).marketplaces.find((m) => m.name === "surf-devkit");
    const source = market && market.marketplaceSource;
    const rows = JSON.parse(process.env.PLUGINS).installed.filter((p) => p.pluginId === "surf-devkit@surf-devkit" && p.installed);
    if (market && !(source && source.sourceType === "local" && ours(source.source))) stop("Codex has a surf-devkit marketplace from another source.");
    if (rows.length === 0) { console.log("add"); process.exit(0); }
    const plugin = rows[0];
    if (!market) stop("surf-devkit came from another source.");
    if (plugin.enabled !== true) stop("surf-devkit is installed but disabled.");
    if (!/^\d+\.\d+\.\d+$/.test(plugin.version)) stop("surf-devkit has a version that is not X.Y.Z.");
    const diff = compare(plugin.version, want);
    if (diff > 0) stop("surf-devkit " + plugin.version + " is newer than the latest release " + want + ".");
    checkAsReleased(path.join(cache, plugin.version), plugin.version);
    const current = diff === 0 && real(source.source) === real(kit);
    console.log((current ? "current " : "update ") + plugin.version);
  '
  state() {
    PLUGINS=$(codex plugin list --json) || return 1
    MARKETS=$(codex plugin marketplace list --json) || return 1
    STATE=$(PLUGINS="$PLUGINS" MARKETS="$MARKETS" node -e "$STATE_JS" "${VERSION#v}" "$KIT" "$CACHE") || return 1
  }
  state || { echo "Nothing was changed." >&2; exit 1; }
  BEFORE=$STATE
  WAS=$(MARKETS="$MARKETS" node -p 'JSON.parse(process.env.MARKETS).marketplaces.find((m) => m.name === "surf-devkit")?.marketplaceSource?.source ?? ""')
  undo() {
    echo "$1" >&2
    if [ -n "$WAS" ] && [ "$WAS" -ef "$KIT" ]; then echo "The surf-devkit marketplace was not changed." >&2; exit 1; fi
    if [ -z "$WAS" ]; then
      if codex plugin marketplace remove surf-devkit > /dev/null; then echo "Removed the surf-devkit marketplace this block added." >&2
      else echo "Could not remove the surf-devkit marketplace this block added: run this step again." >&2; fi
      exit 1
    fi
    codex plugin marketplace remove surf-devkit > /dev/null 2>&1 || :
    if codex plugin marketplace add "$WAS" > /dev/null; then echo "Pointed the surf-devkit marketplace back at $WAS." >&2
    else echo "Could not point the surf-devkit marketplace back at $WAS: run this step again." >&2; fi
    exit 1
  }
  case "$BEFORE" in
    current*) ;;
    *)
      if [ -z "$WAS" ]; then
        codex plugin marketplace add "$KIT" || { echo "codex plugin marketplace add failed; nothing was changed." >&2; exit 1; }
      elif ! [ "$WAS" -ef "$KIT" ]; then
        codex plugin marketplace remove surf-devkit || { echo "codex plugin marketplace remove failed; nothing was changed." >&2; exit 1; }
        codex plugin marketplace add "$KIT" || undo "codex plugin marketplace add failed."
      fi
      codex plugin add "$ID" || undo "codex plugin add failed."
      state || undo "Could not check surf-devkit after codex plugin add."
      case "$STATE" in current*) ;; *) undo "surf-devkit is not at $VERSION after codex plugin add." ;; esac ;;
  esac
  echo "Codex: was ${BEFORE%% *}, now ${STATE#* } enabled with skills surf and surf-app"
)
```

### Cursor or Antigravity

Replace `__AGENT__` with `cursor` or `antigravity`. The pinned
[`skills`](https://github.com/vercel-labs/skills) installer 1.10.1 runs from a
temporary folder, without package scripts, after its npm signatures check. It
copies the skills to `~/.agents/skills` for Cursor and to
`~/.gemini/config/skills` for Antigravity, and records their source in
`~/.agents/.skill-lock.json` (`$XDG_STATE_HOME/skills/.skill-lock.json` when
`XDG_STATE_HOME` is set).

```bash
(
  set +x
  set -eu
  VERSION=__TAG__
  AGENT=__AGENT__
  node -e 'process.exit(/^v\d+\.\d+\.\d+$/.test(process.argv[1]) ? 0 : 1)' "$VERSION" || { echo "Replace __TAG__ with the tag from step 3" >&2; exit 1; }
  KIT="$HOME/.surf-devkit/$VERSION"
  case "$AGENT" in
    cursor) DIR="$HOME/.agents/skills" ;;
    antigravity) DIR="$HOME/.gemini/config/skills" ;;
    *) echo "Replace __AGENT__ with cursor or antigravity" >&2; exit 1 ;;
  esac
  if [ -n "${XDG_STATE_HOME:-}" ]; then LOCK="$XDG_STATE_HOME/skills/.skill-lock.json"; else LOCK="$HOME/.agents/.skill-lock.json"; fi
  PINNED=$(git -C "$KIT" rev-parse -q --verify "refs/tags/$VERSION^{commit}") || { echo "$KIT has no verified $VERSION: run step 3 again" >&2; exit 1; }
  HEAD_COMMIT=$(git -C "$KIT" rev-parse HEAD)
  CHANGES=$(git -C "$KIT" status --porcelain)
  test "$HEAD_COMMIT" = "$PINNED" && test -z "$CHANGES" || { echo "$KIT is not exactly the $VERSION release; left it alone" >&2; exit 1; }
  STATE_JS='
    const fs = require("fs"), path = require("path"), crypto = require("crypto"), { execFileSync } = require("child_process");
    const [want, kit, dir, lockFile] = process.argv.slice(1);
    const stop = (message) => { console.error(message + " Left it alone."); process.exit(1); };
    const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
    const compare = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
    // A release folder made by step 3, for any release: Cursor and Antigravity share one lock.
    const ours = (p) => path.dirname(real(p)) === real(path.dirname(kit)) && /^v\d+\.\d+\.\d+$/.test(path.basename(real(p)));
    const files = (d, prefix = "") => fs.readdirSync(d, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name), prefix + e.name + "/") : [prefix + e.name]));
    const blob = (file) => { const data = fs.readFileSync(file); return crypto.createHash("sha1").update("blob " + data.length + "\0").update(data).digest("hex"); };
    // Stops unless target holds exactly this skill of release v<version>, as kept in its release folder.
    const checkAsReleased = (target, skill, version) => {
      const repo = path.join(path.dirname(kit), "v" + version);
      let listing;
      try { listing = execFileSync("git", ["-C", repo, "ls-tree", "-r", "-z", "refs/tags/v" + version + ":skills/" + skill], { stdio: ["ignore", "pipe", "ignore"] }).toString(); }
      catch { stop("Cannot check " + target + ": " + repo + " does not hold the v" + version + " release."); }
      const released = new Map(listing.split("\0").filter(Boolean).map((line) => [line.slice(line.indexOf("\t") + 1), line.split(" ")[2].split("\t")[0]]));
      const local = files(target);
      if (local.length !== released.size || !local.every((f) => released.get(f) === blob(path.join(target, f)))) stop(target + " differs from the v" + version + " release.");
    };
    const lock = fs.existsSync(lockFile) ? JSON.parse(fs.readFileSync(lockFile, "utf8")).skills || {} : {};
    const states = new Set();
    for (const skill of ["surf", "surf-app"]) {
      const target = path.join(dir, skill);
      // The lock is shared by all agents: its entry counts even where this agent has no copy yet.
      const entry = lock[skill];
      if (entry && !(entry.sourceType === "local" && ours(entry.source))) stop("The skills lock has " + skill + " from another source.");
      if (!fs.existsSync(target)) { states.add("missing"); continue; }
      if (!entry) stop(target + " came from another source.");
      const text = fs.readFileSync(path.join(target, "SKILL.md"), "utf8");
      const version = (/^  version: "(\d+\.\d+\.\d+)"$/m.exec(text) || [])[1];
      if (!version || !text.split("\n").includes("name: " + skill)) stop(target + " is not a Surf Dev Kit skill.");
      const diff = compare(version, want);
      if (diff > 0) stop(target + " is " + version + ", newer than the latest release " + want + ".");
      checkAsReleased(target, skill, version);
      states.add((diff === 0 ? "current " : "update ") + version);
    }
    const list = [...states];
    if (list.length === 1 && list[0].startsWith("current")) console.log(list[0]);
    else console.log(list.some((s) => s.startsWith("update")) ? "update" : "install");
  '
  BEFORE=$(node -e "$STATE_JS" "${VERSION#v}" "$KIT" "$DIR" "$LOCK")
  case "$BEFORE" in
    install | update*)
      WORK=$(mktemp -d)
      trap 'rm -rf "$WORK"' EXIT
      cd "$WORK"
      printf '{"private":true}\n' > package.json
      npm install --registry=https://registry.npmjs.org/ --ignore-scripts --no-audit --no-fund skills@1.10.1
      npm audit signatures --registry=https://registry.npmjs.org/
      DISABLE_TELEMETRY=1 DO_NOT_TRACK=1 ./node_modules/.bin/skills add "$KIT" -g -a "$AGENT" -y
      cd "$HOME" ;;
  esac
  AFTER=$(node -e "$STATE_JS" "${VERSION#v}" "$KIT" "$DIR" "$LOCK")
  case "$AFTER" in current*) ;; *) echo "The skills are not at $VERSION after the install" >&2; exit 1 ;; esac
  echo "$AGENT: was ${BEFORE%% *}, now ${AFTER#* } skills surf and surf-app"
)
```

### DeepSeek Harness

DeepSeek Harness reads user skills from `$DSH_HOME/skills` (`~/.dsh/skills`
by default), ahead of `~/.agents/skills`. The block copies the two skill
folders there from the release folder; it uses no installer and writes no
lock file. It stops, changing nothing, if `$DSH_HOME/skills` is
`~/.agents/skills`, `~/.surf-devkit` or `$DSH_AGENTS_HOME/skills`, is inside
one of them or holds one of them, so a copy Cursor installed and the release
folders stay as they are. It compares folders by their identity on disk, not
by name, so a link or a path that differs only in upper and lower case is
caught too.

It builds the new copies in a temporary folder next to `skills`, never inside
it, and renames them into place. When `skills` is a link to a folder
elsewhere, that temporary folder is made next to the real folder, so the
folder holding it must be writable too. It moves an old copy out only after
checking it, checks it again once moved, and deletes it only after the new
copy is in place. If the block stops half way, it puts an old copy back
where it can; an old copy it cannot put back, or one that changed under it,
is kept, and the block prints where. If something it no longer needs cannot
be deleted (for example a locked file), it says what is left where and exits
non-zero. Only a kill -9 gives it no chance to report: then an old copy may
be left in the temporary folder next to the real `skills` folder.

```bash
(
  set +x
  set -eu
  VERSION=__TAG__
  node -e 'process.exit(/^v\d+\.\d+\.\d+$/.test(process.argv[1]) ? 0 : 1)' "$VERSION" || { echo "Replace __TAG__ with the tag from step 3" >&2; exit 1; }
  KIT="$HOME/.surf-devkit/$VERSION"
  PINNED=$(git -C "$KIT" rev-parse -q --verify "refs/tags/$VERSION^{commit}") || { echo "$KIT has no verified $VERSION: run step 3 again" >&2; exit 1; }
  HEAD_COMMIT=$(git -C "$KIT" rev-parse HEAD)
  CHANGES=$(git -C "$KIT" status --porcelain)
  test "$HEAD_COMMIT" = "$PINNED" && test -z "$CHANGES" || { echo "$KIT is not exactly the $VERSION release; left it alone" >&2; exit 1; }
  NOT_DSH="Run this block from a DeepSeek Harness session: it needs DSH_SHELL=1 and an absolute DSH_HOME, which DeepSeek Harness sets for its shell commands. Nothing was changed."
  test "${DSH_SHELL:-}" = 1 || { echo "$NOT_DSH" >&2; exit 1; }
  case "${DSH_HOME:-}" in /*) ;; *) echo "$NOT_DSH" >&2; exit 1 ;; esac
  # One node process checks, copies and swaps. Its exit handler runs however it
  # ends (except kill -9): it puts a moved old copy back into an empty place,
  # deletes an old copy only once the new one is in place and the old one was
  # checked again after the move, and keeps anything else.
  INSTALL_JS='
    const fs = require("fs"), path = require("path"), crypto = require("crypto"), { execFileSync, spawnSync } = require("child_process");
    const [want, kit] = process.argv.slice(1);
    const SKILLS = ["surf", "surf-app"];
    const say = (fd, line) => fs.writeSync(fd, line + "\n");
    class Stop extends Error {}
    const fail = (message) => { throw new Stop(message); };
    const leave = (message) => fail(message + " Left it alone.");
    const lstat = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
    const compare = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
    const stat = (p) => {
      try { return fs.statSync(p); }
      catch (e) {
        if (e.code === "ENOENT" || e.code === "ENOTDIR") return null;
        leave("Cannot check " + p + " (" + (e.code || e.message) + ").");
      }
    };
    // The nearest existing folder on the way to p (links followed, real path) and
    // the names after it. A link to nothing stops the run: where it leads cannot be checked.
    const nearest = (p) => {
      const rest = [];
      let cur = path.resolve(p);
      while (!stat(cur)) {
        if (lstat(cur)) leave(cur + " is a link to nothing.");
        rest.unshift(path.basename(cur));
        cur = path.dirname(cur);
      }
      return { base: fs.realpathSync(cur), rest };
    };
    // Whether real path d is folder p or inside it, by device and inode, not by name
    // (names can differ in case, or by a link, and still be the same folder).
    const isIn = (d, p) => {
      const { dev, ino } = fs.statSync(p);
      for (let cur = d; ; cur = path.dirname(cur)) {
        const s = fs.statSync(cur);
        if (s.dev === dev && s.ino === ino) return true;
        if (path.dirname(cur) === cur) return false;
      }
    };
    const files = (d, prefix = "") => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      if (e.isDirectory()) return files(path.join(d, e.name), prefix + e.name + "/");
      if (e.isFile()) return [prefix + e.name];
      leave(path.join(d, e.name) + " is not a regular file or folder.");
    });
    const blob = (file) => { const data = fs.readFileSync(file); return crypto.createHash("sha1").update("blob " + data.length + "\0").update(data).digest("hex"); };
    // Stops unless target holds exactly this skill of release v<version>, as kept in its release folder.
    const checkAsReleased = (target, skill, version) => {
      const repo = path.join(path.dirname(kit), "v" + version);
      let listing;
      try { listing = execFileSync("git", ["-C", repo, "ls-tree", "-r", "-z", "refs/tags/v" + version + ":skills/" + skill], { stdio: ["ignore", "pipe", "ignore"] }).toString(); }
      catch { leave("Cannot check " + target + ": " + repo + " does not hold the v" + version + " release."); }
      const released = new Map(listing.split("\0").filter(Boolean).map((line) => [line.slice(line.indexOf("\t") + 1), line.split(" ")[2].split("\t")[0]]));
      const local = files(target);
      if (local.length !== released.size || !local.every((f) => released.get(f) === blob(path.join(target, f)))) leave(target + " differs from the v" + version + " release.");
    };
    // For each skill in dir: missing, current or update (with its version); stops on anything else.
    const state = (dir) => SKILLS.map((skill) => {
      const target = path.join(dir, skill);
      const stat = lstat(target);
      if (!stat) return { skill, need: "missing" };
      if (!stat.isDirectory()) leave(target + " is not a folder this runbook copied.");
      const md = path.join(target, "SKILL.md");
      const text = lstat(md)?.isFile() ? fs.readFileSync(md, "utf8") : "";
      const version = (/^  version: "(\d+\.\d+\.\d+)"$/m.exec(text) || [])[1];
      if (!version || !text.split("\n").includes("name: " + skill)) leave(target + " is not a Surf Dev Kit skill.");
      const diff = compare(version, want);
      if (diff > 0) leave(target + " is " + version + ", newer than the latest release " + want + ".");
      checkAsReleased(target, skill, version);
      return { skill, need: diff < 0 ? "update" : "current", version };
    });
    let dir = null, stage = null;
    const run = {};
    // Paths it could not delete, with the reason; reported, and the run exits non-zero.
    const undeleted = new Map();
    const remove = (p) => {
      try { fs.rmSync(p, { recursive: true, force: true }); undeleted.delete(p); return true; }
      catch (e) { undeleted.set(p, e.code || e.message); return false; }
    };
    // The new copy is in place once it has left the staging folder for the target.
    // Read before the clean-up removes the staging folder.
    const placed = (r) => Boolean(r.placing && !lstat(r.fresh) && lstat(r.target));
    const putBack = (r) => { if (r.old && !lstat(r.target)) { try { fs.renameSync(r.old, r.target); r.old = null; } catch {} } };
    // Every step here catches its own error, so one failure skips neither the rest nor the report.
    const cleanUp = () => {
      if (!stage) return;
      for (const r of Object.values(run)) {
        r.inPlace = placed(r);
        if (r.old && !lstat(r.old)) r.old = null;
        putBack(r);
        if (r.old && r.oldChecked && r.inPlace && remove(r.old)) r.old = null;
      }
      remove(path.join(stage, "new"));
      // A kept backup needs both old/ and its parent.
      if (Object.values(run).some((r) => r.old)) return;
      for (const d of [path.join(stage, "old"), stage]) {
        try { fs.rmdirSync(d); }
        catch (e) { if (e.code !== "ENOENT") undeleted.set(d, e.code || e.message); }
      }
    };
    // What each skill holds now, from the folders themselves.
    const summary = () => {
      const lines = SKILLS.map((skill) => {
        const r = run[skill];
        if (r && r.old) return skill + ": " + (r.inPlace ? "now v" + want + "; " : "") + "its old copy is kept in " + r.old + (lstat(r.target) ? "" : "; nothing is at " + r.target);
        return skill + ": " + (r && r.inPlace ? "now v" + want : "unchanged");
      });
      for (const [p, why] of undeleted) say(2, "Could not delete " + p + " (" + why + "); it is still there.");
      if (undeleted.size === 0 && lines.every((line) => line.endsWith(": unchanged"))) return say(2, "Nothing was changed.");
      lines.forEach((line) => say(2, line));
      if (Object.values(run).some((r) => r.old)) say(2, "Running this step again repairs the install but leaves the copies kept above; the user can delete them.");
    };
    process.on("exit", (code) => {
      try { cleanUp(); }
      finally {
        if (code !== 0 || undeleted.size > 0) summary();
        if (code === 0 && undeleted.size > 0) process.exitCode = 1;
      }
    });
    // Ctrl-C or kill does not stop node half way through a swap: every step is
    // synchronous, so the run and its clean-up finish first.
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => {});
    try {
      const own = path.join(process.env.DSH_HOME, "skills");
      const { base, rest } = nearest(own);
      dir = path.join(base, ...rest);
      const others = [path.join(process.env.HOME, ".agents", "skills"), path.join(process.env.HOME, ".surf-devkit")];
      if (process.env.DSH_AGENTS_HOME) others.push(path.join(process.env.DSH_AGENTS_HOME, "skills"));
      for (const other of others) {
        if (!stat(other)?.isDirectory()) continue;
        // own is other or inside it (checked from its nearest existing folder), or own exists and holds other.
        if (isIn(base, other) || (rest.length === 0 && isIn(fs.realpathSync(other), base))) fail(own + " resolves to " + dir + ", which is " + other + ", is inside it or holds it: DeepSeek Harness needs a skills folder of its own.");
      }
      const before = state(dir);
      const todo = before.filter((s) => s.need !== "current");
      if (todo.length > 0) {
        fs.mkdirSync(path.dirname(dir), { recursive: true });
        stage = fs.mkdtempSync(path.join(path.dirname(dir), ".surf-devkit-staging."));
        fs.mkdirSync(path.join(stage, "new"));
        fs.mkdirSync(path.join(stage, "old"));
        for (const skill of SKILLS) {
          const dest = path.join(stage, "new", skill);
          fs.mkdirSync(dest);
          let tar = null;
          try { tar = execFileSync("git", ["-C", kit, "archive", "--format=tar", "refs/tags/v" + want + ":skills/" + skill], { maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] }); } catch {}
          if (!tar || spawnSync("tar", ["-xf", "-", "-C", dest], { input: tar, stdio: ["pipe", "ignore", "ignore"] }).status !== 0) fail("Could not copy " + skill + " from " + kit + ".");
        }
        let staged;
        try { staged = state(path.join(stage, "new")); } catch { staged = []; }
        if (staged.length !== SKILLS.length || staged.some((s) => s.need !== "current")) fail("The copies made from " + kit + " are not the v" + want + " skills.");
        fs.mkdirSync(dir, { recursive: true });
        for (const { skill, need, version } of todo) {
          const r = run[skill] = { target: path.join(dir, skill), fresh: path.join(stage, "new", skill) };
          if (need === "missing") {
            if (lstat(r.target)) leave(r.target + " appeared while this block ran.");
          } else {
            r.old = path.join(stage, "old", skill);
            try { fs.renameSync(r.target, r.old); } catch { r.old = null; fail("Could not move the old copy of " + skill + " aside; it was not changed."); }
            try { checkAsReleased(r.old, skill, version); r.oldChecked = true; }
            catch (e) {
              if (!(e instanceof Stop)) throw e;
              putBack(r);
              fail(r.target + " changed while this block ran; " + (r.old ? "it could not be put back." : "it was put back. Left it alone."));
            }
          }
          r.placing = true;
          try { fs.renameSync(r.fresh, r.target); }
          catch {
            putBack(r);
            fail("Could not put the v" + want + " copy of " + skill + " in place" + (need === "missing" || r.old ? "." : "; it keeps its old copy."));
          }
          if (r.old && remove(r.old)) r.old = null;
        }
      }
      if (undeleted.size > 0) fail("The skills were copied, but what they replaced could not all be deleted.");
      if (state(dir).some((s) => s.need !== "current")) fail("The skills are not at v" + want + " after the copy.");
      const was = todo.length === 0 ? "current" : todo.some((s) => s.need === "update") ? "update" : "install";
      say(1, "DeepSeek Harness: was " + was + ", now " + want + " skills surf and surf-app");
      say(1, "These are user skills: in a project whose .dsh/skills or .agents/skills has its own surf or surf-app, DeepSeek Harness uses that one.");
    } catch (e) {
      say(2, e instanceof Stop ? e.message : "Stopped: " + e.message);
      process.exitCode = 1;
    }
  '
  node -e "$INSTALL_JS" "${VERSION#v}" "$KIT"
)
```

## 6. Answer the user

One or two sentences, in their language:

- **Success:** the Surf Dev Kit version and that the `surf` and `surf-app`
  skills are installed for their host. If step 5 installed or updated
  anything, add that they load in a new session (Claude Code: or
  `/reload-plugins`). If step 4 printed a `PATH:` line, pass it on: `surf` is
  not found in this shell; in a new terminal, run `surf --version`, and if it
  is not found, add `~/.local/bin` to `PATH` in the shell's startup file.
- **Stopped:** which step stopped and the reason, in a few words. Do not paste
  command output, paths you were not asked about, or anything token-like. If
  the DeepSeek Harness block printed where it kept an old copy of a skill,
  give the user that path: the copy is theirs to delete.
- **Either way:** if step 4 printed `Changed:` lines, name each file the Surf
  CLI installer edited.
