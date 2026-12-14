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
  installed, change settings or PATH, or call the Surf API. If your sandbox
  blocks network access or writes under the home folder, ask the user to
  approve that one block.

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
check; the plugins and skills are installed from it.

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
    git -C "$KIT" -c advice.detachedHead=false checkout --quiet "refs/tags/$VERSION^{commit}"
  else
    NEW=$(mktemp -d)
    trap 'rm -rf "$NEW"' EXIT
    git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$VERSION" "$URL" "$NEW/kit"
    TAG_OBJECT=$(git -C "$NEW/kit" rev-parse "refs/tags/$VERSION")
    test "$TAG_OBJECT" = "$SIGNED" || { echo "Tag $VERSION is not the signed release" >&2; exit 1; }
    mkdir -p "$HOME/.surf-devkit"
    mv "$NEW/kit" "$KIT"
  fi
  HEAD_SHA=$(git -C "$KIT" rev-parse HEAD)
  PINNED=$(git -C "$KIT" rev-parse "refs/tags/$VERSION^{commit}")
  test "$HEAD_SHA" = "$PINNED" || { echo "$KIT is not checked out at $VERSION" >&2; exit 1; }
  echo "Surf Dev Kit $VERSION verified at $KIT"
)
```

Remember the tag it printed (for example `v0.1.0`). In step 5, replace
`__TAG__` with exactly that tag. Do not look it up again.

## 4. Install the Surf CLI

The CLI has its own pinned, signed version. A `surf` that reports 1.0.12 or
newer is kept. A `surf` whose version cannot be read stops the run and is not
touched.

```bash
(
  set +x
  set -eu
  export SURF_TELEMETRY_DISABLED=1
  CLI_VERSION=v1.0.12
  SURF="$HOME/.local/bin/surf"
  cli_version() {
    for ARG in --version version; do
      OUT=$("$1" "$ARG" 2> /dev/null) || continue
      node -e 'const m = /^surf(?: version)? v?(\d+\.\d+\.\d+)$/.exec(process.argv[1].trim()); if (!m) process.exit(1); console.log(m[1]);' "$OUT" && return 0
    done
    return 1
  }
  AT_LEAST_1_0_12='const [a, b, c] = process.argv[1].split(".").map(Number); process.exit((a - 1 || b - 0 || c - 12) >= 0 ? 0 : 1)'
  ON_PATH=$(command -v surf || :)
  for FOUND in "$ON_PATH" "$SURF"; do
    [ -n "$FOUND" ] && { [ -e "$FOUND" ] || [ -L "$FOUND" ]; } || continue
    HAVE=$(cli_version "$FOUND") || { echo "Cannot read the version of $FOUND; left it alone" >&2; exit 1; }
    if node -e "$AT_LEAST_1_0_12" "$HAVE"; then
      echo "Surf CLI $HAVE at $FOUND kept"; exit 0
    fi
  done
  DIR=$(mktemp -d)
  trap 'rm -rf "$DIR"' EXIT
  cd "$DIR"
  curl -fsSLO "https://github.com/asksurf-ai/surf-cli/releases/download/$CLI_VERSION/install.sh"
  gh attestation verify install.sh --repo asksurf-ai/surf-cli --signer-workflow asksurf-ai/surf-cli/.github/workflows/release.yml --source-ref "refs/tags/$CLI_VERSION" --deny-self-hosted-runners
  sh install.sh "$CLI_VERSION"
  HAVE=$(cli_version "$SURF") || { echo "The installed $SURF does not report a version" >&2; exit 1; }
  test "$HAVE" = 1.0.12 || { echo "Expected surf 1.0.12 at $SURF, got $HAVE" >&2; exit 1; }
  echo "Surf CLI 1.0.12 installed at $SURF"
)
```

## 5. Install the skills for your host

Run only the block for your host. Each one first looks at what is installed:

- the same version, unchanged: nothing to do;
- an older version this runbook installed from `~/.surf-devkit/surf-devkit`:
  updated with the host's own update command;
- anything else (another source, a newer version, disabled, files that differ
  from the release they came from): left as it is, and the block stops and
  says why.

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
  HEAD_SHA=$(git -C "$KIT" rev-parse HEAD)
  PINNED=$(git -C "$KIT" rev-parse "refs/tags/$VERSION^{commit}")
  test "$HEAD_SHA" = "$PINNED" || { echo "$KIT is not at $VERSION: run step 3 again" >&2; exit 1; }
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
    console.log((diff === 0 ? "current " : diff < 0 ? "update " : "newer ") + plugin.version);
  '
  state() {
    PLUGINS=$(claude plugin list --json)
    MARKETS=$(claude plugin marketplace list --json)
    PLUGINS="$PLUGINS" MARKETS="$MARKETS" node -e "$STATE_JS" "${VERSION#v}" "$KIT"
  }
  BEFORE=$(state)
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
  case "$AFTER" in current* | newer*) ;; *) echo "surf-devkit is not at $VERSION after the install" >&2; exit 1 ;; esac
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
  HEAD_SHA=$(git -C "$KIT" rev-parse HEAD)
  PINNED=$(git -C "$KIT" rev-parse "refs/tags/$VERSION^{commit}")
  test "$HEAD_SHA" = "$PINNED" || { echo "$KIT is not at $VERSION: run step 3 again" >&2; exit 1; }
  command -v codex > /dev/null || { echo "The codex command is not on PATH" >&2; exit 1; }
  STATE_JS='
    const fs = require("fs");
    const [want, kit] = process.argv.slice(1);
    const stop = (message) => { console.error(message + " Left it alone."); process.exit(1); };
    const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
    const compare = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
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
    console.log((diff === 0 ? "current " : diff < 0 ? "update " : "newer ") + plugin.version);
  '
  state() {
    PLUGINS=$(codex plugin list --json)
    MARKETS=$(codex plugin marketplace list --json)
    PLUGINS="$PLUGINS" MARKETS="$MARKETS" node -e "$STATE_JS" "${VERSION#v}" "$KIT"
  }
  BEFORE=$(state)
  case "$BEFORE" in
    add)
      codex plugin marketplace add "$KIT"
      codex plugin add "$ID" ;;
    install | update*)
      codex plugin add "$ID" ;;
  esac
  AFTER=$(state)
  case "$AFTER" in current* | newer*) ;; *) echo "surf-devkit is not at $VERSION after the install" >&2; exit 1 ;; esac
  CACHE="${CODEX_HOME:-$HOME/.codex}/plugins/cache/surf-devkit/surf-devkit/${AFTER#* }"
  for SKILL in surf surf-app; do
    test -s "$CACHE/skills/$SKILL/SKILL.md" || { echo "Missing $CACHE/skills/$SKILL/SKILL.md" >&2; exit 1; }
  done
  echo "Codex: was ${BEFORE%% *}, now ${AFTER#* } enabled with skills surf and surf-app"
)
```

### Cursor or Antigravity

Replace `__AGENT__` with `cursor` or `antigravity`. The pinned
[`skills`](https://github.com/vercel-labs/skills) installer 1.10.1 runs from a
temporary folder, without package scripts, after its npm signatures check. It
puts the skills in `~/.agents/skills`, and for Antigravity also in
`~/.gemini/config/skills`.

```bash
(
  set +x
  set -eu
  VERSION=__TAG__
  AGENT=__AGENT__
  KIT="$HOME/.surf-devkit/surf-devkit"
  case "$AGENT" in
    cursor) DIRS="$HOME/.agents/skills" ;;
    antigravity) DIRS="$HOME/.agents/skills:$HOME/.gemini/config/skills" ;;
    *) echo "Replace __AGENT__ with cursor or antigravity" >&2; exit 1 ;;
  esac
  node -e 'process.exit(/^v\d+\.\d+\.\d+$/.test(process.argv[1]) ? 0 : 1)' "$VERSION" || { echo "Replace __TAG__ with the tag from step 3" >&2; exit 1; }
  HEAD_SHA=$(git -C "$KIT" rev-parse HEAD)
  PINNED=$(git -C "$KIT" rev-parse "refs/tags/$VERSION^{commit}")
  test "$HEAD_SHA" = "$PINNED" || { echo "$KIT is not at $VERSION: run step 3 again" >&2; exit 1; }
  STATE_JS='
    const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
    const [want, kit, dirs] = process.argv.slice(1);
    const stop = (message) => { console.error(message + " Left it alone."); process.exit(1); };
    const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
    const compare = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
    const git = (...args) => execFileSync("git", ["-C", kit, ...args], { stdio: ["ignore", "pipe", "ignore"] });
    const files = (dir, prefix = "") => fs.readdirSync(dir, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), prefix + e.name + "/") : [prefix + e.name]));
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
    const lockFile = path.join(process.env.HOME, ".agents", ".skill-lock.json");
    const lock = fs.existsSync(lockFile) ? JSON.parse(fs.readFileSync(lockFile, "utf8")).skills || {} : {};
    const states = new Set();
    for (const skill of ["surf", "surf-app"]) {
      for (const dir of dirs.split(":")) {
        const target = path.join(dir, skill);
        if (!fs.existsSync(target)) { states.add("missing"); continue; }
        const entry = lock[skill];
        if (!entry || entry.sourceType !== "local" || real(entry.source) !== real(kit)) stop(target + " came from another source.");
        const text = fs.readFileSync(path.join(target, "SKILL.md"), "utf8");
        const version = (/^  version: "(\d+\.\d+\.\d+)"$/m.exec(text) || [])[1];
        if (!version || !text.split("\n").includes("name: " + skill)) stop(target + " is not a Surf Dev Kit skill.");
        const diff = compare(version, want);
        if (diff > 0) { states.add("newer " + version); continue; }
        if (!asReleased(target, skill, version)) stop(target + " differs from the v" + version + " release, or that release is not in " + kit + ".");
        states.add((diff === 0 ? "current " : "update ") + version);
      }
    }
    const list = [...states];
    if (list.some((s) => s.startsWith("newer"))) {
      if (list.length > 1) stop("Some Surf Dev Kit skills are newer than " + want + " and some are not.");
      console.log(list[0]);
    } else if (list.length === 1 && list[0].startsWith("current")) console.log(list[0]);
    else console.log(list.some((s) => s.startsWith("update")) ? "update" : "install");
  '
  BEFORE=$(node -e "$STATE_JS" "${VERSION#v}" "$KIT" "$DIRS")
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
  AFTER=$(node -e "$STATE_JS" "${VERSION#v}" "$KIT" "$DIRS")
  case "$AFTER" in current* | newer*) ;; *) echo "The skills are not at $VERSION after the install" >&2; exit 1 ;; esac
  echo "$AGENT: was ${BEFORE%% *}, now ${AFTER#* } skills surf and surf-app"
)
```

## 6. Answer the user

One sentence, in their language:

- **Success:** the Surf Dev Kit version and that the `surf` and `surf-app`
  skills are installed for their host. If step 5 installed or updated
  anything, add that they load in a new session (Claude Code: or
  `/reload-plugins`). Nothing else to do.
- **Stopped:** which step stopped and the reason, in a few words. Do not paste
  command output, paths you were not asked about, or anything token-like.
