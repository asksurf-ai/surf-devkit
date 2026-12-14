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
  in the user's project, enable, disable, remove or downgrade anything already
  installed, change settings, or call the Surf API. If your sandbox blocks
  network access or writes under the home folder, ask the user to approve that
  one block.
- One exception, made by the Surf CLI's own installer in step 4: when it
  installs `surf` into `~/.local/bin` and that folder is not on `PATH`, it adds
  it to the startup file of the user's shell (`~/.zshrc`, `~/.bashrc` or
  fish's `config.fish`). Step 6 tells the user.

## 1. Pick your host

You are one of: Claude Code, Codex, Cursor, Antigravity. Use the section for
the agent you are; ask the user only if you cannot tell.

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

Nothing is written until the release is verified. The kit is kept as one clone
at `~/.surf-devkit/surf-devkit`, holding only release tags that passed this
check; the plugins and skills are installed from it. An existing clone only
gets the new tag here: its files move to that tag in step 5, after your host's
install passed its checks.

```bash
(
  set +x
  set -eu
  REPO=asksurf-ai/surf-devkit
  URL="https://github.com/$REPO.git"
  KIT="$HOME/.surf-devkit/surf-devkit"
  VERSION=$(gh api "repos/$REPO/releases/latest" --jq 'select(.draft == false and .prerelease == false and .immutable == true) | .tag_name')
  node -e 'process.exit(/^v\d+\.\d+\.\d+$/.test(process.argv[1]) ? 0 : 1)' "$VERSION" ||
    { echo "No published, immutable vX.Y.Z release of $REPO" >&2; exit 1; }
  SIGNED=$(gh release verify "$VERSION" --repo "$REPO" --format json -q '.verificationResult.statement.subject[0].digest.sha1')
  node -e 'process.exit(/^[0-9a-f]{40}$/.test(process.argv[1]) ? 0 : 1)' "$SIGNED" ||
    { echo "gh release verify returned no object id" >&2; exit 1; }
  if [ -e "$KIT" ]; then
    ORIGIN=$(git -C "$KIT" config --get remote.origin.url)
    CHANGES=$(git -C "$KIT" status --porcelain)
    test "$ORIGIN" = "$URL" || { echo "$KIT is not a clone of $REPO; left it alone" >&2; exit 1; }
    test -z "$CHANGES" || { echo "$KIT has local changes; left it alone" >&2; exit 1; }
    HAVE=$(node -p 'require(process.argv[1] + "/.claude-plugin/plugin.json").version' "$KIT")
    if node -e 'const [a, b] = process.argv.slice(1).map((v) => v.split(".").map(Number)); process.exit((a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0 ? 0 : 1)' "$HAVE" "${VERSION#v}"; then
      echo "$KIT holds $HAVE, newer than the latest release $VERSION; left it alone" >&2; exit 1
    fi
    if LOCAL_TAG=$(git -C "$KIT" rev-parse -q --verify "refs/tags/$VERSION"); then
      test "$LOCAL_TAG" = "$SIGNED" || { echo "Tag $VERSION in $KIT is not the signed release" >&2; exit 1; }
    else
      git -C "$KIT" fetch --quiet --no-tags --depth 1 origin "refs/tags/$VERSION"
      FETCHED=$(git -C "$KIT" rev-parse FETCH_HEAD)
      test "$FETCHED" = "$SIGNED" || { echo "Tag $VERSION is not the signed release" >&2; exit 1; }
      git -C "$KIT" update-ref "refs/tags/$VERSION" "$SIGNED" ""
    fi
  else
    NEW=$(mktemp -d)
    trap 'rm -rf "$NEW"' EXIT
    git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$VERSION" "$URL" "$NEW/kit"
    TAG_OBJECT=$(git -C "$NEW/kit" rev-parse "refs/tags/$VERSION")
    test "$TAG_OBJECT" = "$SIGNED" || { echo "Tag $VERSION is not the signed release" >&2; exit 1; }
    mkdir -p "$HOME/.surf-devkit"
    mv "$NEW/kit" "$KIT"
  fi
  TAG_OBJECT=$(git -C "$KIT" rev-parse "refs/tags/$VERSION")
  test "$TAG_OBJECT" = "$SIGNED" || { echo "Tag $VERSION in $KIT is not the signed release" >&2; exit 1; }
  echo "Surf Dev Kit $VERSION verified at $KIT"
)
```

Remember the tag it printed (for example `v0.1.0`). In step 5, replace
`__TAG__` with exactly that tag. Do not look it up again.

## 4. Install the Surf CLI

The CLI has its own pinned, signed version. What counts is the `surf` that
runs when the user or an agent types `surf`: the one first on `PATH`.

- If that `surf` reports 1.0.12 or newer, it is kept.
- If it is older and is `~/.local/bin/surf`, it is updated in place.
- If it is older and lives anywhere else, or its version cannot be read, the
  block stops and leaves it alone: installing into `~/.local/bin` would not
  change which `surf` runs.
- If no `surf` is on `PATH`, the CLI is installed into `~/.local/bin` (unless
  a 1.0.12 or newer one is already there). Its installer then adds
  `~/.local/bin` to the shell's startup file; if neither that file nor the
  current `PATH` has it, the block stops, because `surf` would not be found.

```bash
(
  set +x
  set -eu
  export SURF_TELEMETRY_DISABLED=1
  CLI_VERSION=v1.0.12
  BIN="$HOME/.local/bin"
  SURF="$BIN/surf"
  cli_version() {
    for ARG in --version version; do
      OUT=$("$1" "$ARG" 2> /dev/null) || continue
      node -e 'const m = /^surf(?: version)? v?(\d+\.\d+\.\d+)$/.exec(process.argv[1].trim()); if (!m) process.exit(1); console.log(m[1]);' "$OUT" && return 0
    done
    return 1
  }
  AT_LEAST_1_0_12='const [a, b, c] = process.argv[1].split(".").map(Number); process.exit((a - 1 || b - 0 || c - 12) >= 0 ? 0 : 1)'
  # The startup file the Surf CLI installer writes to, picked by $SHELL as it does.
  case "${SHELL:-}" in
    */zsh) RC="$HOME/.zshrc" ;;
    */bash) RC="$HOME/.bashrc" ;;
    */fish) RC="$HOME/.config/fish/config.fish" ;;
    *) RC= ;;
  esac
  rc_has_bin() {
    [ -n "$RC" ] && [ -f "$RC" ] && grep -Fq -e "$BIN" -e '$HOME/.local/bin' -e '${HOME}/.local/bin' -e '~/.local/bin' "$RC"
  }
  RC_HAD_BIN=no
  if rc_has_bin; then RC_HAD_BIN=yes; fi
  HAVE=
  ON_PATH=$(command -v surf || :)
  if [ -n "$ON_PATH" ]; then
    HAVE=$(cli_version "$ON_PATH") || { echo "Cannot read the version of $ON_PATH; left it alone" >&2; exit 1; }
    if ! node -e "$AT_LEAST_1_0_12" "$HAVE" && ! [ "$ON_PATH" -ef "$SURF" ]; then
      echo "surf $HAVE at $ON_PATH is older than 1.0.12 and comes first on PATH: ask the user to update or remove it. Left it alone." >&2; exit 1
    fi
  elif [ -e "$SURF" ] || [ -L "$SURF" ]; then
    HAVE=$(cli_version "$SURF") || { echo "Cannot read the version of $SURF; left it alone" >&2; exit 1; }
  fi
  if [ -z "$HAVE" ] || ! node -e "$AT_LEAST_1_0_12" "$HAVE"; then
    DIR=$(mktemp -d)
    trap 'rm -rf "$DIR"' EXIT
    cd "$DIR"
    curl -fsSLO "https://github.com/asksurf-ai/surf-cli/releases/download/$CLI_VERSION/install.sh"
    gh attestation verify install.sh --repo asksurf-ai/surf-cli --signer-workflow asksurf-ai/surf-cli/.github/workflows/release.yml --source-ref "refs/tags/$CLI_VERSION" --deny-self-hosted-runners
    sh install.sh "$CLI_VERSION"
    HAVE=$(cli_version "$SURF") || { echo "The installed $SURF does not report a version" >&2; exit 1; }
    test "$HAVE" = 1.0.12 || { echo "Expected surf 1.0.12 at $SURF, got $HAVE" >&2; exit 1; }
    echo "Surf CLI 1.0.12 installed at $SURF"
  fi
  # Check the surf that will actually run.
  ON_PATH=$(command -v surf || :)
  if [ -n "$ON_PATH" ]; then
    CALLED=$(cli_version "$ON_PATH") || { echo "Cannot read the version of $ON_PATH" >&2; exit 1; }
    node -e "$AT_LEAST_1_0_12" "$CALLED" || { echo "surf on PATH ($ON_PATH) is $CALLED, older than 1.0.12" >&2; exit 1; }
    echo "Surf CLI $CALLED at $ON_PATH"
  elif rc_has_bin; then
    if [ "$RC_HAD_BIN" = yes ]; then
      echo "Surf CLI $HAVE at $SURF"
      echo "PATH: $RC already adds ~/.local/bin; surf is found in new terminals"
    else
      echo "Surf CLI $HAVE at $SURF"
      echo "PATH: the Surf CLI installer added ~/.local/bin to $RC; surf is found in new terminals"
    fi
  else
    echo "Surf CLI $HAVE is at $SURF, but ~/.local/bin is not on PATH: ask the user to add it to their shell's startup file" >&2; exit 1
  fi
)
```

## 5. Install the skills for your host

Run only the block for your host. Each one first looks at what is installed:

- the same version, unchanged: nothing to do;
- an older version this runbook installed from `~/.surf-devkit/surf-devkit`,
  unchanged: updated with the host's own update command;
- anything else (another source, a version newer than the latest release,
  disabled, files that differ from the release they came from): left as it
  is, and the block stops and says why.

Only when all of that passes does it move `~/.surf-devkit/surf-devkit` to the
tag from step 3 and install; a block that stops leaves that folder as it was.
It then checks the result the same way. Nothing is set to update on its own.

### Claude Code

```bash
(
  set +x
  set -eu
  VERSION=__TAG__
  KIT="$HOME/.surf-devkit/surf-devkit"
  ID=surf-devkit@surf-devkit
  node -e 'process.exit(/^v\d+\.\d+\.\d+$/.test(process.argv[1]) ? 0 : 1)' "$VERSION" || { echo "Replace __TAG__ with the tag from step 3" >&2; exit 1; }
  PINNED=$(git -C "$KIT" rev-parse -q --verify "refs/tags/$VERSION^{commit}") || { echo "$KIT has no verified $VERSION: run step 3 again" >&2; exit 1; }
  command -v claude > /dev/null || { echo "The claude command is not on PATH" >&2; exit 1; }
  STATE_JS='
    const fs = require("fs");
    const [want, kit] = process.argv.slice(1);
    const stop = (message) => { console.error(message + " Left it alone."); process.exit(1); };
    const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
    const compare = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
    const market = JSON.parse(process.env.MARKETS).find((m) => m.name === "surf-devkit");
    const rows = JSON.parse(process.env.PLUGINS).filter((p) => p.id === "surf-devkit@surf-devkit");
    if (market && !(market.source === "directory" && real(market.path) === real(kit))) stop("Claude Code has a surf-devkit marketplace from another source.");
    if (rows.length === 0) { console.log(market ? "install" : "add"); process.exit(0); }
    const plugin = rows[0];
    if (rows.length > 1 || plugin.scope !== "user") stop("surf-devkit is installed more than once or not for the user.");
    if (!market) stop("surf-devkit " + plugin.version + " came from another source.");
    if (plugin.enabled !== true) stop("surf-devkit " + plugin.version + " is installed but disabled.");
    if (!/^\d+\.\d+\.\d+$/.test(plugin.version)) stop("surf-devkit has an unknown version " + plugin.version + ".");
    const diff = compare(plugin.version, want);
    if (diff > 0) stop("surf-devkit " + plugin.version + " is newer than the latest release " + want + ".");
    console.log((diff === 0 ? "current " : "update ") + plugin.version);
  '
  state() {
    PLUGINS=$(claude plugin list --json) || return 1
    MARKETS=$(claude plugin marketplace list --json) || return 1
    PLUGINS="$PLUGINS" MARKETS="$MARKETS" node -e "$STATE_JS" "${VERSION#v}" "$KIT"
  }
  BEFORE=$(state)
  CHANGES=$(git -C "$KIT" status --porcelain)
  test -z "$CHANGES" || { echo "$KIT has local changes; left it alone" >&2; exit 1; }
  git -C "$KIT" -c advice.detachedHead=false checkout --quiet "$PINNED"
  case "$BEFORE" in
    add)
      claude plugin marketplace add "$KIT"
      claude plugin install "$ID" ;;
    install)
      claude plugin marketplace update surf-devkit
      claude plugin install "$ID" ;;
    update*)
      claude plugin marketplace update surf-devkit
      claude plugin update "$ID" ;;
  esac
  AFTER=$(state)
  case "$AFTER" in current*) ;; *) echo "surf-devkit is not at $VERSION after the install" >&2; exit 1 ;; esac
  DETAILS=$(claude plugin details "$ID")
  printf '%s\n' "$DETAILS" | grep -Eq 'Skills[[:space:]]+[(]2[)][[:space:]]+surf, surf-app' || { echo "Claude Code does not list the surf and surf-app skills" >&2; exit 1; }
  echo "Claude Code: was ${BEFORE%% *}, now ${AFTER#* } enabled with skills surf and surf-app"
)
```

### Codex

```bash
(
  set +x
  set -eu
  VERSION=__TAG__
  KIT="$HOME/.surf-devkit/surf-devkit"
  ID=surf-devkit@surf-devkit
  node -e 'process.exit(/^v\d+\.\d+\.\d+$/.test(process.argv[1]) ? 0 : 1)' "$VERSION" || { echo "Replace __TAG__ with the tag from step 3" >&2; exit 1; }
  PINNED=$(git -C "$KIT" rev-parse -q --verify "refs/tags/$VERSION^{commit}") || { echo "$KIT has no verified $VERSION: run step 3 again" >&2; exit 1; }
  command -v codex > /dev/null || { echo "The codex command is not on PATH" >&2; exit 1; }
  CACHE="${CODEX_HOME:-$HOME/.codex}/plugins/cache/surf-devkit/surf-devkit"
  STATE_JS='
    const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
    const [want, kit, cache] = process.argv.slice(1);
    const stop = (message) => { console.error(message + " Left it alone."); process.exit(1); };
    const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
    const compare = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
    const git = (...args) => execFileSync("git", ["-C", kit, ...args], { stdio: ["ignore", "pipe", "ignore"] });
    const files = (dir, prefix = "") => fs.readdirSync(dir, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), prefix + e.name + "/") : [prefix + e.name]));
    // True only if target holds exactly the files under dir in the verified tag v<version>.
    const asReleased = (target, dir, version) => {
      const tree = "refs/tags/v" + version + ":" + dir + "/";
      try {
        const released = git("ls-tree", "-r", "--name-only", tree).toString().split("\n").filter(Boolean).sort();
        const local = files(target).sort();
        return released.join("\n") === local.join("\n") &&
          local.every((f) => git("cat-file", "blob", tree + f).equals(fs.readFileSync(path.join(target, f))));
      } catch { return false; }
    };
    const market = JSON.parse(process.env.MARKETS).marketplaces.find((m) => m.name === "surf-devkit");
    const rows = JSON.parse(process.env.PLUGINS).installed.filter((p) => p.pluginId === "surf-devkit@surf-devkit" && p.installed);
    const source = market && market.marketplaceSource;
    if (market && !(source && source.sourceType === "local" && real(source.source) === real(kit))) stop("Codex has a surf-devkit marketplace from another source.");
    if (rows.length === 0) { console.log(market ? "install" : "add"); process.exit(0); }
    const plugin = rows[0];
    if (!market) stop("surf-devkit " + plugin.version + " came from another source.");
    if (plugin.enabled !== true) stop("surf-devkit " + plugin.version + " is installed but disabled.");
    if (!/^\d+\.\d+\.\d+$/.test(plugin.version)) stop("surf-devkit has an unknown version " + plugin.version + ".");
    const diff = compare(plugin.version, want);
    if (diff > 0) stop("surf-devkit " + plugin.version + " is newer than the latest release " + want + ".");
    const skills = path.join(cache, plugin.version, "skills");
    if (!asReleased(skills, "skills", plugin.version)) stop(skills + " differs from the v" + plugin.version + " release, or that release is not in " + kit + ".");
    console.log((diff === 0 ? "current " : "update ") + plugin.version);
  '
  state() {
    PLUGINS=$(codex plugin list --json) || return 1
    MARKETS=$(codex plugin marketplace list --json) || return 1
    PLUGINS="$PLUGINS" MARKETS="$MARKETS" node -e "$STATE_JS" "${VERSION#v}" "$KIT" "$CACHE"
  }
  BEFORE=$(state)
  CHANGES=$(git -C "$KIT" status --porcelain)
  test -z "$CHANGES" || { echo "$KIT has local changes; left it alone" >&2; exit 1; }
  git -C "$KIT" -c advice.detachedHead=false checkout --quiet "$PINNED"
  case "$BEFORE" in
    add)
      codex plugin marketplace add "$KIT"
      codex plugin add "$ID" ;;
    install | update*)
      codex plugin add "$ID" ;;
  esac
  AFTER=$(state)
  case "$AFTER" in current*) ;; *) echo "surf-devkit is not at $VERSION after the install" >&2; exit 1 ;; esac
  echo "Codex: was ${BEFORE%% *}, now ${AFTER#* } enabled with skills surf and surf-app"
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
  KIT="$HOME/.surf-devkit/surf-devkit"
  case "$AGENT" in
    cursor) DIR="$HOME/.agents/skills" ;;
    antigravity) DIR="$HOME/.gemini/config/skills" ;;
    *) echo "Replace __AGENT__ with cursor or antigravity" >&2; exit 1 ;;
  esac
  if [ -n "${XDG_STATE_HOME:-}" ]; then LOCK="$XDG_STATE_HOME/skills/.skill-lock.json"; else LOCK="$HOME/.agents/.skill-lock.json"; fi
  node -e 'process.exit(/^v\d+\.\d+\.\d+$/.test(process.argv[1]) ? 0 : 1)' "$VERSION" || { echo "Replace __TAG__ with the tag from step 3" >&2; exit 1; }
  PINNED=$(git -C "$KIT" rev-parse -q --verify "refs/tags/$VERSION^{commit}") || { echo "$KIT has no verified $VERSION: run step 3 again" >&2; exit 1; }
  STATE_JS='
    const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
    const [want, kit, dir, lockFile] = process.argv.slice(1);
    const stop = (message) => { console.error(message + " Left it alone."); process.exit(1); };
    const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
    const compare = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
    const git = (...args) => execFileSync("git", ["-C", kit, ...args], { stdio: ["ignore", "pipe", "ignore"] });
    const files = (d, prefix = "") => fs.readdirSync(d, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name), prefix + e.name + "/") : [prefix + e.name]));
    // True only if target holds exactly the files of this skill in the verified tag v<version>.
    const asReleased = (target, skill, version) => {
      const tree = "refs/tags/v" + version + ":skills/" + skill + "/";
      try {
        const released = git("ls-tree", "-r", "--name-only", tree).toString().split("\n").filter(Boolean).sort();
        const local = files(target).sort();
        return released.join("\n") === local.join("\n") &&
          local.every((f) => git("cat-file", "blob", tree + f).equals(fs.readFileSync(path.join(target, f))));
      } catch { return false; }
    };
    const lock = fs.existsSync(lockFile) ? JSON.parse(fs.readFileSync(lockFile, "utf8")).skills || {} : {};
    const states = new Set();
    for (const skill of ["surf", "surf-app"]) {
      const target = path.join(dir, skill);
      if (!fs.existsSync(target)) { states.add("missing"); continue; }
      const entry = lock[skill];
      if (!entry || entry.sourceType !== "local" || real(entry.source) !== real(kit)) stop(target + " came from another source.");
      const text = fs.readFileSync(path.join(target, "SKILL.md"), "utf8");
      const version = (/^  version: "(\d+\.\d+\.\d+)"$/m.exec(text) || [])[1];
      if (!version || !text.split("\n").includes("name: " + skill)) stop(target + " is not a Surf Dev Kit skill.");
      const diff = compare(version, want);
      if (diff > 0) stop(target + " is " + version + ", newer than the latest release " + want + ".");
      if (!asReleased(target, skill, version)) stop(target + " differs from the v" + version + " release, or that release is not in " + kit + ".");
      states.add((diff === 0 ? "current " : "update ") + version);
    }
    const list = [...states];
    if (list.length === 1 && list[0].startsWith("current")) console.log(list[0]);
    else console.log(list.some((s) => s.startsWith("update")) ? "update" : "install");
  '
  BEFORE=$(node -e "$STATE_JS" "${VERSION#v}" "$KIT" "$DIR" "$LOCK")
  CHANGES=$(git -C "$KIT" status --porcelain)
  test -z "$CHANGES" || { echo "$KIT has local changes; left it alone" >&2; exit 1; }
  git -C "$KIT" -c advice.detachedHead=false checkout --quiet "$PINNED"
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

## 6. Answer the user

One or two sentences, in their language:

- **Success:** the Surf Dev Kit version and that the `surf` and `surf-app`
  skills are installed for their host. If step 5 installed or updated
  anything, add that they load in a new session (Claude Code: or
  `/reload-plugins`). If step 4 printed a line starting with `PATH:`, add
  that line's news: which file puts `~/.local/bin` on `PATH` (and whether the
  Surf CLI installer just added it), and that `surf` is found in a new
  terminal. Nothing else to do.
- **Stopped:** which step stopped and the reason, in a few words. Do not paste
  command output, paths you were not asked about, or anything token-like.
