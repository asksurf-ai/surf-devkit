// Runs the shell blocks of INSTALL.md, exactly as written there, against a
// throwaway HOME: a local git "GitHub" holding v0.1.0 and v0.2.0, and fake
// gh, curl, npm, claude and codex that accept only the arguments the
// runbook uses and log every call. Real git and node do the rest, so a block
// that skips a check, keeps going after one fails, or touches an install it
// does not own fails here. Nothing reaches the network or the real home.
//
// Run: node --test test/install.test.mjs

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL = fs.readFileSync(path.join(ROOT, 'INSTALL.md'), 'utf8');
const BLOCKS = [...INSTALL.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
const block = (marker) => {
  const found = BLOCKS.filter((b) => b.includes(marker));
  assert.equal(found.length, 1, `INSTALL.md must have exactly one block containing ${marker}`);
  return found[0];
};
const STEPS = {
  prereq: block('Prerequisites OK'),
  release: block('releases/latest'),
  cli: block('surf-cli'),
  skills: block('install-skills.mjs'),
};
const ZSH = ['/bin/zsh', '/usr/bin/zsh'].find((p) => fs.existsSync(p));

const dirs = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const tempDir = (name) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`)));
  dirs.push(dir);
  return dir;
};
const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, mode ? { mode } : undefined);
};
const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' },
  }).trim();

// The "GitHub" repository: one annotated tag per release, made once for all tests.
const REMOTE = tempDir('surf-devkit-remote');
const kitFiles = (version) => ({
  '.claude-plugin/plugin.json': JSON.stringify({ name: 'surf-devkit', version }),
  'README.md': `# Surf Dev Kit ${version}\n`,
  'bin/create-surf-app.mjs': `// create-surf-app ${version}\n`,
  'bin/surf-devkit-update.mjs': version === '0.2.0'
    ? git(ROOT, 'show', 'v0.2.0:bin/surf-devkit-update.mjs') + '\n'
    : version === '0.2.1'
      ? git(ROOT, 'show', 'v0.2.1:bin/surf-devkit-update.mjs') + '\n'
      : fs.readFileSync(path.join(ROOT, 'bin/surf-devkit-update.mjs'), 'utf8'),
  'INSTALL.md': INSTALL,
  ...Object.fromEntries(['release.mjs', 'github.mjs', 'install-skills.mjs', 'legacy-skills.json', 'migrate-plugins.mjs']
    .map(file => ['bin/' + file, fs.readFileSync(path.join(ROOT, 'bin', file))])),
  'skills/surf/SKILL.md': `---\nname: surf\nmetadata:\n  version: "${version}"\n---\n\n# surf\n`,
  'skills/surf-devkit/SKILL.md': `---\nname: surf-devkit\nmetadata:\n  version: "${version}"\n---\n\n# surf-devkit\n`,
});
git(REMOTE, 'init', '-q', '-b', 'main');
// The kit's own version, whose release folder the skills' update check names.
const CURRENT = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const FIXTURE_VERSIONS = [...new Set(['0.1.0', '0.2.0', '0.2.1', '0.3.0', '0.4.0', CURRENT])].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
// v0.4.0 ships its INSTALL.md as a symlink.
for (const version of FIXTURE_VERSIONS) {
  for (const [rel, text] of Object.entries(kitFiles(version))) write(path.join(REMOTE, rel), text);
  if (version === '0.4.0') {
    fs.rmSync(path.join(REMOTE, 'INSTALL.md'));
    fs.symlinkSync('README.md', path.join(REMOTE, 'INSTALL.md'));
  }
  git(REMOTE, 'add', '-A');
  git(REMOTE, 'commit', '-qm', `release ${version}`);
  git(REMOTE, 'tag', '-a', `v${version}`, '-m', `v${version}`);
}
const TAG_OBJECT = Object.fromEntries(FIXTURE_VERSIONS.map((version) => [`v${version}`, git(REMOTE, 'rev-parse', `refs/tags/v${version}`)]));
const release = (tag, fields = {}) => ({ tag_name: tag, draft: false, prerelease: false, immutable: true, ...fields });

// Fakes. Each one reads its scenario from FAKE_CONFIG (JSON), keeps its state
// in the throwaway HOME and appends "<tool> <args>" to FAKE_LOG. A call whose
// "<tool> <args>" starts with an entry of config.failOn exits 1 before it
// changes anything.
const FAKE_HEAD = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2), line = args.join(' ');
const config = JSON.parse(process.env.FAKE_CONFIG || '{}');
const HOME = process.env.HOME;
const call = path.basename(process.argv[1]) + ' ' + line;
fs.appendFileSync(process.env.FAKE_LOG, call + '\\n');
const fail = (message, code = 1) => { process.stderr.write(message + '\\n'); process.exit(code); };
if ((config.failOn || []).some((prefix) => call.startsWith(prefix))) fail('fake: injected failure: ' + call);
const unexpected = () => fail('fake: unexpected call: ' + line, 99);
`;

const JQ = 'select(.draft == false and .prerelease == false and .immutable == true) | .tag_name';
const SIGNED_QUERY = '.verificationResult.statement.subject[0].digest.sha1';
const ATTEST =
  'attestation verify install.sh --repo asksurf-ai/surf-cli --signer-workflow asksurf-ai/surf-cli/.github/workflows/release.yml --source-ref refs/tags/v1.0.12 --deny-self-hosted-runners';
// The flags after the file name when step 4 and the update check verify a surf binary.
const CLI_ATTEST_FLAGS = '--repo asksurf-ai/surf-cli --signer-workflow asksurf-ai/surf-cli/.github/workflows/release.yml --deny-self-hosted-runners --format json';

// Like surf-cli v1.0.12's install.sh: the binary goes to
// ~/.local/share/surf/versions/1.0.12/surf with a symlink in ~/.local/bin and,
// only when PATH does not contain that folder and $SHELL is zsh, bash or fish,
// the folder is appended to that shell's startup file unless the file already
// names it anywhere (comments included). The binary is a fake surf (see
// fakeSurf) attested for v1.0.12, or for the version in config.cliInstalls.
const FAKE_CLI_INSTALLER = String.raw`set -eu
[ "$1" = v1.0.12 ] || exit 98
ATTESTED=$(node -p 'JSON.parse(process.env.FAKE_CONFIG).cliInstalls || "1.0.12"')
BIN="$HOME/.local/bin"
DEST="$HOME/.local/share/surf/versions/1.0.12"
mkdir -p "$BIN" "$DEST"
printf '#!/bin/sh\n# attested-ref: refs/tags/v%s\necho "ran-surf $0 $*" >> "$FAKE_LOG"\necho surf version 9.9.9\n' "$ATTESTED" > "$DEST/surf"
chmod +x "$DEST/surf"
ln -sf "$DEST/surf" "$BIN/surf"
case ":$PATH:" in *":$BIN:"*) exit 0 ;; esac
case "$SHELL" in
  */zsh) RC="$HOME/.zshrc" ;;
  */bash) RC="$HOME/.bashrc" ;;
  */fish) RC="$HOME/.config/fish/config.fish" ;;
  *) exit 0 ;;
esac
if [ -f "$RC" ] && grep -Fq "$BIN" "$RC"; then exit 0; fi
mkdir -p "$(dirname "$RC")"
printf '\n# surf CLI\nexport PATH="%s:$PATH"\n' "$BIN" >> "$RC"
`;

const FAKES = {
  gh: `${FAKE_HEAD}
if (line === 'auth token --hostname github.com') {
  if (config.ghTokenKilled) process.kill(process.pid, 'SIGKILL');
  process.exit(config.ghNoToken || config.ghSignedOut ? 1 : 0);
}
if (line === 'auth status' || line === 'auth status --hostname github.com') process.exit(config.ghStatusFails || config.ghNoToken || config.ghSignedOut ? 1 : 0);
if (line === 'api repos/asksurf-ai/surf-devkit/releases/latest') {
  if (config.apiFails) fail('offline');
  console.log(JSON.stringify(config.latest));
  process.exit(0);
}
if (line === ${JSON.stringify(`api repos/asksurf-ai/surf-devkit/releases/latest --jq ${JQ}`)}) {
  if (config.apiFails) fail(config.errorText || 'gh: HTTP 502: Bad Gateway');
  const r = config.latest;
  if (!r) fail('gh: Not Found (HTTP 404)');
  if (!r.draft && !r.prerelease && r.immutable === true) console.log(r.tag_name);
  process.exit(0);
}
const verify = /^release verify (\\S+) --repo asksurf-ai\\/surf-devkit --format json -q (.+)$/.exec(line);
if (verify && verify[2] === ${JSON.stringify(SIGNED_QUERY)}) {
  const signed = (config.signed || {})[verify[1]];
  if (!signed) fail(config.errorText || 'gh: release verification failed');
  console.log(signed);
  process.exit(0);
}
if (line === ${JSON.stringify(ATTEST)}) {
  if (!fs.existsSync('install.sh')) fail('no install.sh here', 99);
  process.exit(config.attestFails ? 1 : 0);
}
// A file's build attestations: one per "# attested-ref: <ref>" line in it (see
// fakeSurf), as gh prints them with --format json. Reads the file, never runs it.
// config.attestationOutput replaces what gh prints, for every file.
const cliAttest = /^attestation verify (\\S+) (.+)$/.exec(line);
if (cliAttest && cliAttest[2] === ${JSON.stringify(CLI_ATTEST_FLAGS)}) {
  if (config.attestationOutput !== undefined) {
    process.stdout.write(config.attestationOutput);
    process.exit(0);
  }
  const text = fs.existsSync(cliAttest[1]) ? fs.readFileSync(cliAttest[1], 'utf8') : '';
  const refs = [...text.matchAll(/^# attested-ref: (.*)$/gm)].map((m) => m[1]);
  if (refs.length === 0) fail(config.errorText || 'gh: HTTP 404: Not Found');
  console.log(JSON.stringify(refs.map((ref) => ({ verificationResult: { signature: { certificate: { sourceRepositoryRef: ref } } } }))));
  process.exit(0);
}
unexpected();
`,
  curl: `${FAKE_HEAD}
if (line === '-fsSLO https://github.com/asksurf-ai/surf-cli/releases/download/v1.0.12/install.sh') {
  fs.writeFileSync('install.sh', ${JSON.stringify(FAKE_CLI_INSTALLER)});
  process.exit(0);
}
if (args.length === 10 && args[0] === '-sS' && args[1] === '--connect-timeout' && args[2] === '10' && args[3] === '--max-time' && args[4] === '60' && args[5] === '-H' && args[6] === 'Accept: application/vnd.github+json' && args[7] === '-w' && args[8] === '\\\\n%{http_code}') {
  const url = args[9];
  const respond = (status, body) => {
    process.stdout.write((typeof body === 'string' ? body : JSON.stringify(body)) + '\\n' + status);
    process.exit(0);
  };
  if (url === 'https://api.github.com/repos/asksurf-ai/surf-devkit/releases/latest') {
    if (config.curlNetworkError) fail('curl: network error', 7);
    if (config.curlApiStatus) respond(config.curlApiStatus, { message: 'refused' });
    if (!config.latest) respond(404, { message: 'Not Found' });
    respond(200, config.latest);
  }
  const refMatch = /^https:\\/\\/api\\.github\\.com\\/repos\\/asksurf-ai\\/surf-devkit\\/git\\/ref\\/tags\\/([^/]+)$/.exec(url);
  if (refMatch) {
    if (config.curlTagNetworkError || config.curlNetworkError) fail('curl: network error', 7);
    if (config.curlTagStatus || config.curlApiStatus) respond(config.curlTagStatus || config.curlApiStatus, { message: 'refused' });
    const sha = (config.signed || {})[refMatch[1]];
    if (!sha) respond(404, { message: 'Not Found' });
    respond(200, { ref: 'refs/tags/' + refMatch[1], object: { sha } });
  }
  const attestMatch = /^https:\\/\\/api\\.github\\.com\\/repos\\/asksurf-ai\\/surf-cli\\/attestations\\/sha256:([0-9a-f]{64})$/.exec(url);
  if (attestMatch) {
    if (config.curlAttestNetworkError) fail('curl: network error', 7);
    if (config.curlAttestStatus) respond(config.curlAttestStatus, { message: 'refused' });
    const payload = (config.attestByDigest || {})[attestMatch[1]];
    if (!payload) respond(404, { message: 'Not Found' });
    respond(200, payload);
  }
}
unexpected();
`,
  npm: '#!/bin/sh\nexit 99\n',
  claude: '#!/bin/sh\necho "[]"\n',
  codex: '#!/bin/sh\necho \'{"installed":[],"marketplaces":[]}\'\n',
};

// A PATH directory with system tools and node, but guaranteed to omit gh
// even on hosts where gh lives in /usr/bin or alongside node (e.g. Homebrew).
const NO_GH_SYS = tempDir('surf-devkit-no-gh-sys');
for (const dir of ['/usr/bin', '/bin']) {
  if (!fs.existsSync(dir)) continue;
  for (const name of fs.readdirSync(dir)) {
    if (name === 'gh' || name === 'node') continue;
    const dst = path.join(NO_GH_SYS, name);
    if (!fs.existsSync(dst)) {
      try { fs.symlinkSync(path.join(dir, name), dst); } catch { /* ignore races */ }
    }
  }
}
fs.symlinkSync(process.execPath, path.join(NO_GH_SYS, 'node'));

// A fresh machine: throwaway HOME whose git config sends the GitHub URL to REMOTE.
function machine() {
  const home = tempDir('surf-devkit-home');
  const bin = path.join(home, '.fake-bin');
  const binNoGh = path.join(home, '.fake-bin-no-gh');
  for (const [name, source] of Object.entries(FAKES)) {
    write(path.join(bin, name), source, 0o755);
    if (name !== 'gh') write(path.join(binNoGh, name), source, 0o755);
  }
  write(path.join(home, '.gitconfig'), `[url "file://${REMOTE}"]\n\tinsteadOf = https://github.com/asksurf-ai/surf-devkit.git\n`);
  const log = path.join(home, '.fake-log');
  write(log, '');
  const tmp = path.join(home, '.tmp');
  fs.mkdirSync(tmp);
  const env = {
    HOME: home,
    TMPDIR: tmp,
    PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
    GIT_CONFIG_NOSYSTEM: '1',
    FAKE_LOG: log,
    LANG: 'C',
  };
  const pathFor = (pathFirst, hideGh) =>
    [...pathFirst, ...(hideGh ? [binNoGh, NO_GH_SYS] : [env.PATH])].join(':');
  return {
    home,
    calls: () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean),
    clearCalls: () => write(log, ''),
    // pathFirst: folders put before the fakes on PATH. extraEnv: e.g. XDG_STATE_HOME;
    // a variable set to undefined there is left out. SHELL is the shell running the
    // block unless loginShell says otherwise.
    run(step, { config = {}, tag = 'v0.1.0', shell = '/bin/bash', loginShell = shell, pathFirst = [], extraEnv = {}, hideGh = false } = {}) {
      let script = STEPS[step].replaceAll('__DIR__', '$HOME/.agents/skills');
      if (tag !== null) script = script.replaceAll('__TAG__', tag);
      const args = shell.endsWith('zsh') ? ['-f', '-c', script] : ['--norc', '--noprofile', '-c', script];
      const runEnv = { ...env, ...extraEnv, PATH: pathFor(pathFirst, hideGh), SHELL: loginShell, FAKE_CONFIG: JSON.stringify(config) };
      const r = spawnSync(shell, args, { cwd: home, env: runEnv, encoding: 'utf8' });
      return { code: r.status, out: r.stdout, err: r.stderr };
    },
    install(tag, args) {
      const file = path.join(home, '.surf-devkit', tag, 'bin/install-skills.mjs');
      return spawnSync(process.execPath, [file, ...args], { cwd: home, env, encoding: 'utf8' });
    },
    // Runs the update checker of the release folder for `from` (or another script).
    update({ config = {}, from = 'v0.1.0', script, pathFirst = [], extraEnv = {}, hideGh = false } = {}) {
      const file = script || path.join(home, '.surf-devkit', from, 'bin/surf-devkit-update.mjs');
      const runEnv = { ...env, PATH: pathFor(pathFirst, hideGh), FAKE_CONFIG: JSON.stringify(config), ...extraEnv };
      const r = spawnSync(process.execPath, [file], { cwd: home, env: runEnv, encoding: 'utf8' });
      return { code: r.status, out: r.stdout, err: r.stderr };
    },
  };
}

const SHELLS = ['/bin/bash', ZSH].filter(Boolean);
// One test per shell; the shell's name is added to the test name.
const eachShell = (name, fn) => SHELLS.forEach((shell) => test(`${name} (${path.basename(shell)})`, () => fn(shell)));

const LATEST_V1 = { latest: release('v0.1.0'), signed: { ...TAG_OBJECT } };
const LATEST_V2 = { latest: release('v0.2.0'), signed: { ...TAG_OBJECT } };
const KIT = (m, tag) => path.join(m.home, '.surf-devkit', tag);
const commitOf = (tag) => git(REMOTE, 'rev-parse', `refs/tags/${tag}^{commit}`);
// Every file under dir (all of it, or all but a top-level .git) with its content.
const filesOf = (dir, { withGit = true } = {}) => {
  const out = {};
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (!withGit && !rel && e.name === '.git') continue;
      if (e.isDirectory()) walk(path.join(d, e.name), `${rel}${e.name}/`);
      else out[rel + e.name] = fs.readFileSync(path.join(d, e.name), 'base64');
    }
  };
  walk(dir, '');
  return out;
};
// What a release folder holds: its checkout, tags and working files.
const folderState = (dir) => ({ head: git(dir, 'rev-parse', 'HEAD'), refs: git(dir, 'show-ref'), files: filesOf(dir, { withGit: false }) });
const ok = (r) => assert.equal(r.code, 0, `exit ${r.code}\n${r.out}\n${r.err}`);
const failed = (r, pattern) => {
  assert.notEqual(r.code, 0, `expected a failure\n${r.out}`);
  assert.match(r.err, pattern);
};

test('prerequisites: gh is optional and anonymous mode prints the Unsigned notice', () => {
  const m = machine();
  const signed = m.run('prereq');
  ok(signed);
  assert.match(signed.out, /Prerequisites OK/);
  assert.doesNotMatch(signed.out, /^Unsigned:/m);

  for (const opts of [{ config: { ghNoToken: true } }, { hideGh: true }]) {
    const anon = m.run('prereq', opts);
    ok(anon);
    assert.match(anon.out, /^Unsigned: .*HTTPS without signature verification.*gh auth login.*run this again/m);
    assert.match(anon.out, /Prerequisites OK/);
  }
});

eachShell('release: picks the latest signed release into its own folder at that tag', (shell) => {
  const m = machine();
  const r = m.run('release', { config: LATEST_V2, shell });
  ok(r);
  assert.match(r.out, /Surf Dev Kit v0\.2\.0 verified \(signed\) at .*\.surf-devkit\/v0\.2\.0$/m);
  assert.equal(git(KIT(m, 'v0.2.0'), 'rev-parse', 'HEAD'), commitOf('v0.2.0'));
  assert.deepEqual(fs.readdirSync(path.join(m.home, '.surf-devkit')), ['v0.2.0']);
});

eachShell('release: each release gets its own folder and an older one is untouched', (shell) => {
  const m = machine();
  ok(m.run('release', { config: LATEST_V1, shell }));
  const before = folderState(KIT(m, 'v0.1.0'));
  ok(m.run('release', { config: LATEST_V2, shell }));
  assert.equal(git(KIT(m, 'v0.2.0'), 'rev-parse', 'HEAD'), commitOf('v0.2.0'));
  assert.deepEqual(folderState(KIT(m, 'v0.1.0')), before);
  // Running it again finds the folder exactly as released and changes nothing.
  const again = m.run('release', { config: LATEST_V2, shell });
  ok(again);
  assert.match(again.out, /v0\.2\.0 verified/);
  assert.deepEqual(fs.readdirSync(path.join(m.home, '.surf-devkit')).sort(), ['v0.1.0', 'v0.2.0']);
});

for (const [name, arrange, config] of [
  ['a file was edited', (dir) => fs.appendFileSync(path.join(dir, 'skills/surf/SKILL.md'), 'edited\n'), LATEST_V1],
  ['HEAD moved off the tag', (dir) => git(dir, 'commit', '-q', '--allow-empty', '-m', 'moved'), LATEST_V1],
  ['origin is another repository', (dir) => git(dir, 'remote', 'set-url', 'origin', 'https://github.com/someone/surf-devkit.git'), LATEST_V1],
  ['its tag is not the signed object', () => {}, { latest: release('v0.1.0'), signed: { 'v0.1.0': TAG_OBJECT['v0.2.0'] } }],
]) {
  eachShell(`release: an existing folder that is not exactly that release is left alone: ${name}`, (shell) => {
    const m = machine();
    ok(m.run('release', { config: LATEST_V1, shell }));
    arrange(KIT(m, 'v0.1.0'));
    const before = folderState(KIT(m, 'v0.1.0'));
    failed(m.run('release', { config, shell }), /is not exactly the signed v0\.1\.0 release; left it alone/);
    assert.deepEqual(folderState(KIT(m, 'v0.1.0')), before);
  });
}

for (const [name, config, pattern] of [
  ['no release published', { signed: TAG_OBJECT }, /Not Found/],
  ['latest is a draft', { latest: release('v0.2.0', { draft: true }), signed: TAG_OBJECT }, /No published, immutable/],
  ['latest is a prerelease', { latest: release('v0.2.0', { prerelease: true }), signed: TAG_OBJECT }, /No published, immutable/],
  ['latest is not immutable', { latest: release('v0.2.0', { immutable: false }), signed: TAG_OBJECT }, /No published, immutable/],
  ['tag is not vX.Y.Z', { latest: release('v0.2.0-rc.1'), signed: TAG_OBJECT }, /No published, immutable/],
  ['signature check fails', { latest: release('v0.2.0'), signed: {} }, /verification failed/],
  ['tag is not the signed object', { latest: release('v0.2.0'), signed: { 'v0.2.0': TAG_OBJECT['v0.1.0'] } }, /not the signed release/],
]) {
  eachShell(`release: stops without touching HOME when ${name}`, (shell) => {
    const m = machine();
    failed(m.run('release', { config, shell }), pattern);
    assert.equal(fs.existsSync(path.join(m.home, '.surf-devkit')), false);
  });
}

const SURF_BIN = (m) => path.join(m.home, '.local/bin/surf');
const LOCAL_BIN = (m) => path.join(m.home, '.local/bin');
const TAG = (version) => `refs/tags/v${version}`;
// A fake surf with one build attestation per ref given (none: not attested).
// Running it logs "ran-surf <path> <args>"; it always claims 9.9.9, so a check
// that trusts what surf says about itself shows up.
const fakeSurf = (file, ...refs) =>
  write(file, `#!/bin/sh\n${refs.map((ref) => `# attested-ref: ${ref}\n`).join('')}echo "ran-surf $0 $*" >> "$FAKE_LOG"\necho surf version 9.9.9\n`, 0o755);
const ranSurf = (m) => m.calls().filter((c) => c.startsWith('ran-surf'));
const readOr = (file, fallback = '') => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : fallback);
const NOT_ON_PATH = /^PATH: ~\/\.local\/bin is not on PATH in this shell, so surf is not found here\./m;
const ATTESTED_1_0_12 = /^# attested-ref: refs\/tags\/v1\.0\.12$/m;
// Files that are not a verified Surf CLI build of 1.0.12 or newer.
const UNVERIFIED = [
  ['no attestation (gh fails) though it says 9.9.9', []],
  ['an attestation from refs/heads/main', ['refs/heads/main']],
  ['an attestation from v1.0.11', [TAG('1.0.11')]],
  ['an attestation from a prerelease tag', [TAG('1.0.12-rc.1')]],
  ['attestations from two tags', [TAG('1.0.12'), TAG('1.0.13')]],
];

for (const shell of SHELLS) {
  const sh = path.basename(shell);
  const rcName = `.${sh}rc`;

  test(`CLI (${sh}): installs 1.0.12 only after the attestation check and reports the startup file its installer edited`, () => {
    const m = machine();
    const rc = path.join(m.home, rcName);
    assert.notEqual(m.run('cli', { shell, config: { attestFails: true } }).code, 0);
    assert.equal(fs.existsSync(SURF_BIN(m)), false);
    const r = m.run('cli', { shell });
    ok(r);
    assert.match(readOr(SURF_BIN(m)), ATTESTED_1_0_12);
    assert.match(readOr(rc), new RegExp(`export PATH="${LOCAL_BIN(m)}:`));
    assert.deepEqual(r.out.match(/^Changed: .*$/gm), [`Changed: the Surf CLI installer edited ~/${rcName}`]);
    assert.match(r.out, /^Surf CLI 1\.0\.12 installed at ~\/\.local\/bin\/surf$/m);
    assert.match(r.out, NOT_ON_PATH);
    // A second run keeps that surf and installs nothing.
    m.clearCalls();
    const again = m.run('cli', { shell });
    ok(again);
    assert.match(again.out, NOT_ON_PATH);
    assert.doesNotMatch(again.out, /Changed:/);
    assert.ok(!m.calls().some((c) => c.startsWith('curl')));
    assert.deepEqual(ranSurf(m), []);
  });

  test(`CLI (${sh}): a commented-out PATH line is not reported as surf being found`, () => {
    const m = machine();
    const rc = path.join(m.home, rcName);
    const text = `# export PATH="${LOCAL_BIN(m)}:$PATH"\n`;
    write(rc, text);
    const r = m.run('cli', { shell });
    ok(r);
    assert.match(r.out, NOT_ON_PATH);
    assert.doesNotMatch(r.out, /found in new terminals|Changed:/);
    assert.equal(fs.readFileSync(rc, 'utf8'), text);
  });

  test(`CLI (${sh}): reports the startup file the installer edited even when the installed surf fails its attestation check`, () => {
    const m = machine();
    const r = m.run('cli', { shell, config: { cliInstalls: '1.0.11' } });
    failed(r, /The installed .*\/\.local\/bin\/surf is not a verified Surf CLI build of 1\.0\.12 or newer/);
    assert.match(r.out, new RegExp(`^Changed: the Surf CLI installer edited ~/${rcName.replace('.', '\\.')}$`, 'm'));
    assert.deepEqual(ranSurf(m), []);
  });

  test(`CLI (${sh}): surf installed but not on PATH succeeds with a PATH line`, () => {
    const m = machine();
    const r = m.run('cli', { shell, loginShell: '/bin/sh' });
    ok(r);
    assert.match(r.out, NOT_ON_PATH);
    assert.doesNotMatch(r.out, /Changed:/);
    assert.match(readOr(SURF_BIN(m)), ATTESTED_1_0_12);
  });

  test(`CLI (${sh}): an unverified surf first on PATH outside ~/.local/bin stops the run without running it, even with a verified one in ~/.local/bin`, () => {
    for (const [name, refs] of UNVERIFIED) {
      const m = machine();
      const other = path.join(m.home, 'other-bin');
      fakeSurf(path.join(other, 'surf'), ...refs);
      fakeSurf(SURF_BIN(m), TAG('1.0.13'));
      const before = { other: readOr(path.join(other, 'surf')), local: filesOf(LOCAL_BIN(m)) };
      const r = m.run('cli', { shell, pathFirst: [other] });
      failed(r, /other-bin\/surf comes first on PATH and is not a verified Surf CLI build of 1\.0\.12 or newer, so it was not run: ask the user to remove it or move it later on PATH, then run this step again\./);
      assert.deepEqual(ranSurf(m), [], name);
      assert.deepEqual({ other: readOr(path.join(other, 'surf')), local: filesOf(LOCAL_BIN(m)) }, before, name);
      assert.ok(!m.calls().some((c) => c.startsWith('curl')), name);
      assert.doesNotMatch(r.err, /9\.9\.9/, name);
    }
  });

  test(`CLI (${sh}): reinstalls 1.0.12 over an unverified ~/.local/bin/surf without running it, on PATH or not`, () => {
    for (const [name, refs] of UNVERIFIED) {
      for (const onPath of [true, false]) {
        const where = `${name}, ${onPath ? 'on PATH' : 'not on PATH'}`;
        const m = machine();
        fakeSurf(SURF_BIN(m), ...refs);
        const r = m.run('cli', { shell, pathFirst: onPath ? [LOCAL_BIN(m)] : [] });
        ok(r);
        assert.match(r.out, onPath ? /^Surf CLI 1\.0\.12 at .*\.local\/bin\/surf$/m : /^Surf CLI 1\.0\.12 installed at ~\/\.local\/bin\/surf$/m, where);
        assert.match(readOr(SURF_BIN(m)), ATTESTED_1_0_12, where);
        assert.deepEqual(ranSurf(m), [], where);
        if (onPath) assert.equal(fs.existsSync(path.join(m.home, rcName)), false, `${where}: PATH already had ~/.local/bin, no rc change`);
      }
    }
  });

  test(`CLI (${sh}): keeps a verified 1.0.12 first on PATH outside ~/.local/bin, without running it`, () => {
    const m = machine();
    const other = path.join(m.home, 'other-bin');
    fakeSurf(path.join(other, 'surf'), TAG('1.0.12'));
    const r = m.run('cli', { shell, pathFirst: [other] });
    ok(r);
    assert.match(r.out, /^Surf CLI 1\.0\.12 at .*other-bin\/surf$/m);
    assert.ok(!m.calls().some((c) => c.startsWith('curl')));
    assert.equal(fs.existsSync(LOCAL_BIN(m)), false);
    assert.deepEqual(ranSurf(m), []);
  });

  test(`CLI (${sh}): keeps a verified 1.0.13 in ~/.local/bin, on PATH or not: never a downgrade`, () => {
    for (const onPath of [true, false]) {
      const m = machine();
      fakeSurf(SURF_BIN(m), TAG('1.0.13'));
      const before = readOr(SURF_BIN(m));
      const r = m.run('cli', { shell, pathFirst: onPath ? [LOCAL_BIN(m)] : [] });
      ok(r);
      assert.match(r.out, onPath ? /^Surf CLI 1\.0\.13 at .*\.local\/bin\/surf$/m : /^Surf CLI 1\.0\.13 installed at ~\/\.local\/bin\/surf$/m);
      assert.equal(readOr(SURF_BIN(m)), before);
      assert.ok(!m.calls().some((c) => c.startsWith('curl')));
      assert.deepEqual(ranSurf(m), []);
    }
  });
}


function installed(config = LATEST_V1) {
  const m = machine();
  ok(m.run('release', { config }));
  ok(m.run('skills', { tag: config.latest.tag_name }));
  m.clearCalls();
  return m;
}
const skills = m => path.join(m.home, '.agents/skills');
function update(m, options = {}) {
  const response = m.update({ config: LATEST_V2, ...options });
  ok(response);
  return JSON.parse(response.out);
}

for (const [reason, latest, signed = TAG_OBJECT] of [
  ['invalid tag', release('v0.2.0-beta')],
  ['draft', release('v0.2.0', { draft: true })],
  ['prerelease', release('v0.2.0', { prerelease: true })],
  ['mutable', release('v0.2.0', { immutable: false })],
  ['missing proof', release('v0.2.0'), {}],
  ['wrong object', release('v0.2.0'), { 'v0.2.0': TAG_OBJECT['v0.1.0'] }],
  ['symlinked runbook', release('v0.4.0')],
]) {
  test('update rejects ' + reason + ' without publishing a checkout or switching skills', () => {
    const m = installed();
    const before = filesOf(skills(m));
    assert.equal(update(m, { config: { latest, signed } }).status, 'verification-failed');
    assert.deepEqual(filesOf(skills(m)), before);
    assert.deepEqual(fs.readdirSync(KIT(m, '')).sort(), ['installs.json', 'v0.1.0']);
  });
}

test('downgrade cannot replace current skills', () => {
  const m = installed(LATEST_V2);
  const before = filesOf(skills(m));
  assert.equal(update(m, { config: LATEST_V1, from: 'v0.2.0' }).status, 'kept-newer');
  assert.deepEqual(filesOf(skills(m)), before);
});

test('the verified successor refreshes registered skills, keeps the old checkout and throttles for 24 hours', () => {
  const m = installed();
  const before = folderState(KIT(m, 'v0.1.0'));
  assert.equal(update(m).status, 'updated');
  for (const name of ['surf-devkit', 'surf']) {
    assert.equal(JSON.parse(readOr(path.join(skills(m), name, '.surf-devkit.json'))).tag, 'v0.2.0');
  }
  assert.deepEqual(folderState(KIT(m, 'v0.1.0')), before);
  m.clearCalls();
  assert.equal(update(m, { from: 'v0.2.0' }).cached, true);
  assert.deepEqual(m.calls(), []);
  const file = KIT(m, '.update-check');
  write(file, JSON.stringify({ ...JSON.parse(readOr(file)), checkedAt: new Date(Date.now() - 86400001) }));
  assert.equal(update(m, { from: 'v0.2.0' }).status, 'current');
  assert.ok(m.calls().some(c => c.startsWith('gh release verify')));
});

test('opt-out never queries gh or writes a record', () => {
  const m = installed();
  const before = filesOf(m.home);
  assert.equal(update(m, { extraEnv: { SURF_DEVKIT_AUTO_UPDATE: '0' } }).status, 'off');
  assert.deepEqual(filesOf(m.home), before);
});

test('a cached object cannot authorize an edited installer', () => {
  const m = installed();
  update(m);
  write(KIT(m, 'v0.2.0/bin/install-skills.mjs'), 'process.exit(0)');
  assert.equal(update(m).status, 'check-failed');
});

test('only an attested 1.0.12+ CLI gets the install instruction and no binary is run for discovery', () => {
  for (const version of ['1.0.11', '1.0.12', 'invalid']) {
    const m = installed();
    fakeSurf(SURF_BIN(m), TAG(version));
    const { cli } = update(m, { pathFirst: [LOCAL_BIN(m)] });
    assert.equal(!!cli.step, version === '1.0.12');
    assert.deepEqual(ranSurf(m), []);
  }
});

test('step 5 omits missing legacy skills and quiet locks and prints a one-line removal', () => {
  const m = machine();
  ok(m.run('release', { config: LATEST_V2 }));
  const step = () => {
    const result = m.run('skills', { tag: 'v0.2.0' });
    ok(result);
    return result.out;
  };
  const source = KIT(m, 'v0.1.1');
  write(path.join(m.home, '.agents/.skill-lock.json'), JSON.stringify({
    version: 3, skills: { 'surf-app': { sourceType: 'local', source } },
  }));
  const first = step();
  assert.doesNotMatch(first, /missing|surf-app|Skills lock/);
  for (const name of ['surf-devkit', 'surf']) {
    assert.ok(first.includes(name + ' current v0.2.0 (new install)'));
    assert.equal(first.split('\n').filter(line => line.trimStart().startsWith(name + ' ')).length, 1);
  }
  write(path.join(skills(m), 'surf-app/SKILL.md'), execFileSync('git', ['show', 'v0.1.1:skills/surf-app/SKILL.md'], { cwd: ROOT }));
  const out = step();
  assert.match(out, /surf-app → removed/);
  assert.doesNotMatch(out, /surf-app missing/);
  assert.match(out, /^Skills lock .*removed surf-app.*\.bak$/m);
  assert.doesNotMatch(step(), /surf-app|Skills lock/);
});

const LATEST_PATCH = { latest: release('v0.2.1'), signed: TAG_OBJECT };
const record = p => ({ path: p, real: p });

function patchFixture() {
  const m = installed(LATEST_V2);
  ok(m.run('release', { config: LATEST_PATCH }));
  const registry = KIT(m, 'installs.json');
  const shared = skills(m);
  const check = (dir, tag) => {
    for (const name of ['surf-devkit', 'surf']) {
      assert.equal(JSON.parse(readOr(path.join(dir, name, '.surf-devkit.json'))).tag, tag);
      assert.equal(readOr(path.join(dir, name, 'SKILL.md')), readOr(KIT(m, tag + '/skills/' + name + '/SKILL.md')));
    }
  };
  const run = (tag, args, code = 0) => {
    const r = m.install(tag, [...args, '--json']);
    assert.equal(r.status, code, r.stdout + r.stderr);
    const report = JSON.parse(r.stdout);
    assert.equal(report.errors.length === 0, code === 0);
    return report;
  };
  const add = (...dirs) => run('v0.2.0', dirs.flatMap(d => ['--dir', d]));
  const patch = (...args) => run('v0.2.1', ['--refresh', ...args]);
  const again = (...args) => {
    const before = readOr(registry);
    assert.deepEqual(patch(...args).dirs.flatMap(d => d.changes), []);
    assert.equal(readOr(registry), before);
  };
  return { m, shared, registry, check, run, add, patch, again };
}

test('refresh skips a moved directory until an explicit install registers its new location', () => {
  const { m, shared, registry, check, run, add, patch, again } = patchFixture();
  const p = m.home + '/.claude/skills';
  const moved = m.home + '/dotfiles';
  const other = m.home + '/.qoder/skills';
  add(p);
  fs.renameSync(p, moved);
  fs.symlinkSync(moved, p);
  const before = filesOf(moved);
  assert.ok(patch().notes.some(note => note.includes(p) && /moved/.test(note)));
  check(shared, 'v0.2.1');
  assert.deepEqual(JSON.parse(readOr(registry)).dirs, [record(shared), record(p)]);
  again();
  run('v0.2.1', ['--dir', other]);
  check(other, 'v0.2.1');
  assert.deepEqual(filesOf(moved), before);
  assert.ok(run('v0.2.1', ['--dir', p]).notes.some(note => note.includes(moved)));
  assert.deepEqual(JSON.parse(readOr(registry)).dirs, [record(shared), record(other), { path: p, real: moved }]);
  check(moved, 'v0.2.1');
  again('--dir', p);
});

for (const parentFirst of [true, false]) {
  test('explicit directory supersedes a recorded ' + (parentFirst ? 'parent' : 'child') + ' without touching its skills', () => {
    const { m, shared, registry, check, add, patch, again } = patchFixture();
    const parent = m.home + '/.trae';
    const child = parent + '/skills';
    const [old, dest] = parentFirst ? [parent, child] : [child, parent];
    add(old);
    const before = filesOf(old + '/surf-devkit');
    const result = patch('--dir', dest);
    assert.ok(result.notes.some(note => note.includes(old) && /overlap/.test(note)));
    assert.deepEqual(JSON.parse(readOr(registry)).dirs, [record(shared), record(dest)]);
    check(dest, 'v0.2.1');
    check(shared, 'v0.2.1');
    check(old, 'v0.2.0');
    assert.deepEqual(filesOf(old + '/surf-devkit'), before);
    again('--dir', dest);
  });
}

test('refresh drops a deleted agent without recreating it, even when it was the last record', () => {
  const { m, shared, registry, check, add, patch, again } = patchFixture();
  const p = m.home + '/.trae/skills';
  add(p);
  fs.rmSync(path.dirname(p), { recursive: true });
  assert.ok(patch().notes.some(note => note.includes(p) && /step 5/.test(note)));
  check(shared, 'v0.2.1');
  assert.deepEqual(JSON.parse(readOr(registry)).dirs, [record(shared)]);
  again();
  assert.ok(!fs.existsSync(path.dirname(p)));
  fs.rmSync(shared, { recursive: true });
  assert.equal(patch().dirs.length, 0);
  assert.deepEqual(JSON.parse(readOr(registry)), { version: 1, dirs: [] });
  assert.ok(!fs.existsSync(shared));
});

test('a truncated registry recovers Claude and WorkBuddy, preserves the original and includes explicit installs', () => {
  const { m, shared, registry, check, add, patch, again } = patchFixture();
  const claude = m.home + '/.claude/skills';
  const workbuddy = m.home + '/.workbuddy/skills';
  const custom = m.home + '/custom';
  const foreign = m.home + '/.qwen/skills';
  add(claude, workbuddy);
  write(foreign + '/surf-devkit/.surf-devkit.json', '{"kit":"surf-devkit","tag":"v0.2.0"}');
  const before = filesOf(foreign);
  const broken = readOr(registry).slice(0, -3);
  write(registry, broken);
  const result = patch('--dir', custom);
  const backup = fs.readdirSync(KIT(m, '')).find(p => /^installs\.json\.invalid-\d{8}T\d{6}Z$/.test(p));
  assert.ok(backup);
  assert.ok(result.notes.some(note => note.includes(backup)));
  assert.equal(readOr(KIT(m, backup)), broken);
  const expected = [shared, claude, workbuddy, custom];
  assert.deepEqual(new Set(JSON.parse(readOr(registry)).dirs), new Set(expected.map(record)));
  for (const p of expected) check(p, 'v0.2.1');
  again();
  assert.deepEqual(filesOf(foreign), before);
});

test('explicit invalid paths still exit 1 and a skipped record is printed without --json', () => {
  const { m, shared, registry, check, run } = patchFixture();
  for (const p of ['relative', '/', m.home + '/a/../b', KIT(m, 'bad'), m.home]) {
    run('v0.2.1', ['--dir', p], 1);
  }
  check(shared, 'v0.2.0');
  assert.deepEqual(JSON.parse(readOr(registry)).dirs, [record(shared)]);
  write(registry, JSON.stringify({ version: 1, dirs: [{ path: shared }] }));
  const r = m.install('v0.2.1', ['--refresh']);
  assert.equal(r.status, 0);
  assert.ok(r.stdout.includes(shared));
  assert.match(r.stdout, /Missing path or real/);
});

test('an edited surf-devkit stays byte-identical while another directory finishes retiring legacy skills', () => {
  const { m, shared, check, add, patch, again } = patchFixture();
  const p = m.home + '/.claude/skills';
  add(p);
  fs.appendFileSync(p + '/surf-devkit/SKILL.md', 'edited\n');
  const before = filesOf(p + '/surf-devkit');
  const backup = shared + '/.surf-devkit-backup-surf-app';
  write(backup + '/SKILL.md', execFileSync('git', ['show', 'v0.1.1:skills/surf-app/SKILL.md'], { cwd: ROOT }));
  const result = patch();
  const edited = result.dirs.find(d => d.dir === p);
  assert.deepEqual(edited.skills['surf-devkit'], { status: 'modified', tag: 'v0.2.0' });
  assert.match(edited.note, /edited surf-devkit.*v0\.2\.0.*Restore/);
  assert.equal(edited.skills.surf.tag, 'v0.2.1');
  check(shared, 'v0.2.1');
  assert.ok(!fs.existsSync(backup));
  again();
  assert.deepEqual(filesOf(p + '/surf-devkit'), before);
});

test('the v0.2.0 updater reports partial when the new installer keeps an edited surf-devkit', () => {
  const m = installed(LATEST_V2);
  fs.appendFileSync(skills(m) + '/surf-devkit/SKILL.md', 'edited\n');
  const before = filesOf(skills(m) + '/surf-devkit');
  const result = update(m, { from: 'v0.2.0', config: LATEST_PATCH });
  assert.equal(result.status, 'partial');
  assert.equal(result.tag, 'v0.2.1');
  assert.deepEqual(filesOf(skills(m) + '/surf-devkit'), before);
  assert.equal(JSON.parse(readOr(skills(m) + '/surf/.surf-devkit.json')).tag, 'v0.2.1');
});

test('registry notes alone make an update partial, even with no directories left', () => {
  const m = installed(LATEST_PATCH);
  fs.rmSync(skills(m), { recursive: true });
  const result = update(m, { from: 'v0.2.1', config: { latest: release('v0.3.0'), signed: TAG_OBJECT } });
  assert.equal(result.status, 'partial');
  assert.deepEqual(JSON.parse(readOr(KIT(m, 'installs.json'))).dirs, []);
});

test('a real directory error exits 1 while the other directory still upgrades', () => {
  const { m, shared, check, add, run } = patchFixture();
  const p = m.home + '/.claude/skills';
  add(p);
  const backup = p + '/.surf-devkit-backup-surf/SKILL.md';
  write(backup, 'mine');
  const result = run('v0.2.1', ['--refresh'], 1);
  assert.match(result.errors[0], /Unverified backup/);
  assert.equal(readOr(backup), 'mine');
  check(shared, 'v0.2.1');
  check(p, 'v0.2.0');
});

const LATEST_CURRENT = { latest: release('v' + CURRENT), signed: TAG_OBJECT };

function sha256Text(text) {
  return createHash('sha256').update(text).digest('hex');
}

function slsaFixture(digest, ref, {
  repository = 'https://github.com/asksurf-ai/surf-cli',
  workflowPath = '.github/workflows/release.yml',
  runner = 'github-hosted',
} = {}) {
  const stmt = {
    _type: 'https://in-toto.io/Statement/v1',
    subject: [{ name: 'artifact', digest: { sha256: digest } }],
    predicateType: 'https://slsa.dev/provenance/v1',
    predicate: {
      buildDefinition: {
        externalParameters: { workflow: { ref, repository, path: workflowPath } },
        internalParameters: { github: { runner_environment: runner } },
      },
    },
  };
  return {
    attestations: [{
      bundle: {
        dsseEnvelope: {
          payloadType: 'application/vnd.in-toto+json',
          payload: Buffer.from(JSON.stringify(stmt)).toString('base64'),
        },
      },
    }],
  };
}

test('A1: updater forwards deduped ~-shortened notes on partial and cached runs, and omits notes when empty', () => {
  // Clean update: no notes field.
  const clean = installed(LATEST_V1);
  const cleanRes = update(clean, { from: 'v0.1.0', config: LATEST_CURRENT });
  assert.equal(cleanRes.status, 'updated');
  assert.equal('notes' in cleanRes, false);
  const cleanCached = update(clean, { from: 'v0.1.0', config: LATEST_CURRENT });
  assert.equal(cleanCached.cached, true);
  assert.equal(cleanCached.status, 'unchanged');
  assert.equal('notes' in cleanCached, false);

  // Edited surf-devkit + moved directory: notes forwarded, deduped, HOME shortened to ~, preserved on cached run.
  const m = installed(LATEST_V1);
  const claude = m.home + '/.claude/skills';
  const moved = m.home + '/dotfiles-claude';
  assert.equal(m.install('v0.1.0', ['--dir', claude]).status, 0);
  fs.renameSync(claude, moved);
  fs.symlinkSync(moved, claude);
  fs.appendFileSync(skills(m) + '/surf-devkit/SKILL.md', 'edited\n');

  const partial = update(m, { from: 'v0.1.0', config: LATEST_CURRENT });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.tag, 'v' + CURRENT);
  assert.equal(Array.isArray(partial.notes), true);
  assert.equal(partial.notes.length, 2);
  assert.ok(partial.notes.some(n => n.includes('~/.claude/skills') && /Recorded directory moved/.test(n)));
  assert.ok(partial.notes.some(n => /Kept your edited surf-devkit at v0\.1\.0/.test(n)));
  assert.ok(partial.notes.every(n => !n.includes(m.home)));

  // Cached repeat returns the same notes without hitting gh/curl.
  m.clearCalls();
  const cached = update(m, { from: 'v0.1.0', config: LATEST_CURRENT });
  assert.equal(cached.cached, true);
  assert.equal(cached.status, 'partial');
  assert.deepEqual(cached.notes, partial.notes);
  assert.deepEqual(m.calls(), []);
});

test('A3: real published v0.2.0 and v0.2.1 updaters both return partial for a moved record, and print() shows the note once', () => {
  for (const from of ['v0.2.0', 'v0.2.1']) {
    for (const trailingSlash of [false, true]) {
      const m = installed({ latest: release(from), signed: TAG_OBJECT });
      const claude = m.home + '/.claude/skills';
      const moved = m.home + '/dotfiles-claude';
      assert.equal(m.install(from, ['--dir', claude]).status, 0);
      if (trailingSlash) {
        const reg = KIT(m, 'installs.json');
        const data = JSON.parse(readOr(reg));
        data.dirs = data.dirs.map(d => (d.real === claude ? { ...d, path: claude + '/' } : d));
        write(reg, JSON.stringify(data, null, 2) + '\n');
      }
      fs.renameSync(claude, moved);
      fs.symlinkSync(moved, claude);
      const result = update(m, { from, config: LATEST_CURRENT });
      assert.equal(result.status, 'partial', `${from}, trailingSlash=${trailingSlash}`);
      assert.equal(result.tag, 'v' + CURRENT);

      // R4: JSON report.dirs[].dir must preserve exact recorded spelling (including trailing /).
      const expectedDir = trailingSlash ? claude + '/' : claude;
      const jsonOut = m.install('v' + CURRENT, ['--refresh', '--json']);
      assert.equal(jsonOut.status, 0, jsonOut.stderr);
      const report = JSON.parse(jsonOut.stdout);
      const skipped = report.dirs.find(d => Object.keys(d.skills).length === 0);
      assert.ok(skipped, 'expected an empty-skills skipped item in report.dirs');
      assert.equal(skipped.dir, expectedDir, `${from}, trailingSlash=${trailingSlash}`);
      assert.deepEqual(skipped.skills, {});
      assert.deepEqual(skipped.changes, []);
      assert.deepEqual(skipped.backups, []);
      assert.ok(report.notes.includes(skipped.note));

      // Human print() output includes the exact recorded path on its own line and prints its skip note once.
      const printed = m.install('v' + CURRENT, ['--refresh']);
      assert.equal(printed.status, 0, printed.stderr);
      const lines = printed.stdout.split('\n');
      assert.ok(lines.includes(expectedDir), `expected exact dir line ${expectedDir} in:\n${printed.stdout}`);
      const matches = lines.filter(line => line.includes('Recorded directory moved'));
      assert.equal(matches.length, 1, `expected one moved note line, got:\n${printed.stdout}`);
    }
  }
});

test('R1: offline credential check prevents auth-status failure from downgrading to anonymous, and enforces .update-check mode', () => {
  // Credential present (gh auth token ok) + auth status failing -> signed path fails in steps 2-4, curl never called.
  const m2 = machine();
  const s2 = m2.run('prereq', { config: { ghStatusFails: true } });
  failed(s2, /gh auth status failed/);
  assert.doesNotMatch(s2.out, /^Unsigned:/m);
  assert.ok(!m2.calls().some(c => c.startsWith('curl')));

  const m3 = machine();
  const s3 = m3.run('release', { config: { ghStatusFails: true, ...LATEST_CURRENT } });
  failed(s3, /gh auth status failed/);
  assert.equal(fs.existsSync(path.join(m3.home, '.surf-devkit')), false);
  assert.ok(!m3.calls().some(c => c.startsWith('curl')));

  const m4 = machine();
  ok(m4.run('release', { config: LATEST_CURRENT }));
  m4.clearCalls();
  const s4 = m4.run('cli', { tag: 'v' + CURRENT, config: { ghStatusFails: true } });
  failed(s4, /gh auth status failed/);
  assert.equal(fs.existsSync(SURF_BIN(m4)), false);
  assert.ok(!m4.calls().some(c => c.startsWith('curl')));

  // Updater: credential present + auth status failing -> offline, no curl, nothing recorded.
  const mUpd = installed(LATEST_V1);
  const uOff = update(mUpd, { from: 'v0.1.0', config: { ghStatusFails: true, ...LATEST_CURRENT } });
  assert.equal(uOff.status, 'offline');
  assert.equal(uOff.offline, true);
  assert.equal('cli' in uOff, false);
  assert.ok(!mUpd.calls().some(c => c.startsWith('curl')));
  assert.equal(fs.existsSync(KIT(mUpd, '.update-check')), false);
  assert.equal(fs.existsSync(KIT(mUpd, 'v' + CURRENT)), false);

  // Updater: unsigned record is NOT taken by a signed run (cached or offline).
  const mMode = installed(LATEST_V1);
  const anonUp = update(mMode, { from: 'v0.1.0', hideGh: true, config: LATEST_CURRENT });
  assert.equal(anonUp.status, 'updated');
  assert.equal(JSON.parse(readOr(KIT(mMode, '.update-check'))).mode, 'unsigned');

  // Signed run with auth status failing must NOT reuse the unsigned record (returns offline, no refresh, no curl).
  mMode.clearCalls();
  const signedOff = update(mMode, { from: 'v0.1.0', config: { ghStatusFails: true, ...LATEST_CURRENT } });
  assert.equal(signedOff.status, 'offline');
  assert.equal(signedOff.offline, true);
  assert.equal(signedOff.cached, undefined);
  assert.ok(!mMode.calls().some(c => c.startsWith('curl')));

  // Signed run with release verify failing must NOT take the cached unsigned record; fails verification, no curl, clears record.
  mMode.clearCalls();
  const signedFail = update(mMode, { from: 'v0.1.0', config: { latest: release('v' + CURRENT), signed: {} } });
  assert.equal(signedFail.status, 'verification-failed');
  assert.equal(signedFail.cached, undefined);
  assert.ok(!mMode.calls().some(c => c.startsWith('curl')));
  assert.equal(fs.existsSync(KIT(mMode, '.update-check')), false);

  // Legacy record without a mode field (from v0.2.x) counts as signed and IS taken by an anonymous run.
  const mLegacy = installed(LATEST_V1);
  ok(mLegacy.run('release', { config: LATEST_CURRENT }));
  write(
    KIT(mLegacy, '.update-check'),
    JSON.stringify({ checkedAt: new Date().toISOString(), verified: { tag: 'v' + CURRENT, tagObject: TAG_OBJECT['v' + CURRENT] } }) + '\n',
  );
  mLegacy.clearCalls();
  const anonCached = update(mLegacy, { from: 'v0.1.0', hideGh: true, config: { curlApiStatus: 500 } });
  assert.equal(anonCached.cached, true);
  assert.equal(anonCached.status, 'updated');
  assert.ok(!mLegacy.calls().some(c => c.startsWith('curl')));
});

test('mode: signed-mode verification failures never fall back to anonymous curl requests', () => {
  // Step 3: gh release verify fails -> curl never called.
  const m1 = machine();
  failed(m1.run('release', { config: { latest: release('v' + CURRENT), signed: {} } }), /verification failed/);
  assert.ok(!m1.calls().some(c => c.startsWith('curl')));

  // Step 3: gh api fails -> curl never called.
  const m2 = machine();
  failed(m2.run('release', { config: { apiFails: true } }), /Bad Gateway/);
  assert.ok(!m2.calls().some(c => c.startsWith('curl')));

  // Step 4: gh attestation verify install.sh fails -> api.github.com never called via curl.
  const m3 = machine();
  ok(m3.run('release', { config: LATEST_CURRENT }));
  m3.clearCalls();
  assert.notEqual(m3.run('cli', { tag: 'v' + CURRENT, config: { attestFails: true } }).code, 0);
  assert.ok(!m3.calls().some(c => c.includes('api.github.com')));

  // Updater: gh release verify fails -> verification-failed, curl never called, nothing recorded.
  const m4 = installed(LATEST_V1);
  assert.equal(update(m4, { config: { latest: release('v' + CURRENT), signed: {} } }).status, 'verification-failed');
  assert.ok(!m4.calls().some(c => c.startsWith('curl')));
  assert.equal(fs.existsSync(KIT(m4, '.update-check')), false);

  // Updater: gh api fails -> offline, curl never called.
  const m5 = installed(LATEST_V1);
  assert.equal(update(m5, { config: { apiFails: true } }).status, 'offline');
  assert.ok(!m5.calls().some(c => c.startsWith('curl')));
});

test('updater: gh auth token killed (as on its timeout) stays offline and does not take an unsigned record', () => {
  const m = installed(LATEST_V1);
  const anonymous = update(m, { hideGh: true, config: LATEST_CURRENT });
  assert.equal(JSON.parse(readOr(KIT(m, '.update-check'))).mode, 'unsigned', JSON.stringify(anonymous));

  m.clearCalls();
  const stuck = update(m, { config: { ...LATEST_CURRENT, ghTokenKilled: true } });
  assert.equal(stuck.status, 'offline');
  assert.equal(stuck.offline, true);
  assert.equal('cached' in stuck, false);
  assert.equal('cli' in stuck, false);
  assert.ok(!m.calls().some(c => c.startsWith('curl')));
});

for (const [label, modeOpts] of [
  ['gh missing', { hideGh: true }],
  ['gh without credential', { config: { ghNoToken: true } }],
]) {
  eachShell(`release anonymous (${label}): verifies unsigned via curl, filters invalid releases, and refuses API errors`, (shell) => {
    const m = machine();
    const r = m.run('release', {
      shell,
      ...modeOpts,
      config: { ...(modeOpts.config || {}), ...LATEST_CURRENT },
    });
    ok(r);
    assert.match(r.out, new RegExp(`Surf Dev Kit v${CURRENT.replaceAll('.', '\\.')} verified \\(unsigned\\) at .*\\.surf-devkit/v${CURRENT.replaceAll('.', '\\.')}$`, 'm'));
    assert.equal(git(KIT(m, 'v' + CURRENT), 'rev-parse', 'HEAD'), commitOf('v' + CURRENT));
    assert.ok(m.calls().some(c => c.includes('https://api.github.com/repos/asksurf-ai/surf-devkit/releases/latest')));
    assert.ok(m.calls().some(c => c.includes(`https://api.github.com/repos/asksurf-ai/surf-devkit/git/ref/tags/v${CURRENT}`)));

    // R2a + S4: rejects draft, prerelease, mutable/missing immutable, bad tags, wrong tag object, and ref 404.
    const invalidCases = [
      ['draft', { latest: release('v0.2.0', { draft: true }), signed: TAG_OBJECT }, /No published, immutable/],
      ['prerelease', { latest: release('v0.2.0', { prerelease: true }), signed: TAG_OBJECT }, /No published, immutable/],
      ['immutable false', { latest: release('v0.2.0', { immutable: false }), signed: TAG_OBJECT }, /No published, immutable/],
      ['immutable missing', { latest: { tag_name: 'v0.2.0', draft: false, prerelease: false }, signed: TAG_OBJECT }, /No published, immutable/],
      ['tag with suffix', { latest: release('v0.2.0-beta'), signed: TAG_OBJECT }, /No published, immutable/],
      ['tag with newline', { latest: release('v0.2.0\n'), signed: TAG_OBJECT }, /No published, immutable/],
      ['tag with shell text', { latest: release('v0.2.0;touch $HOME/pwned'), signed: TAG_OBJECT }, /No published, immutable/],
      ['wrong tag object', { latest: release('v0.2.0'), signed: { 'v0.2.0': TAG_OBJECT['v0.1.0'] } }, /not the unsigned release/],
      ['ref 404', { latest: release('v0.2.0'), signed: {} }, /Tag v0\.2\.0 was not found on GitHub/],
    ];
    for (const [name, cfg, pattern] of invalidCases) {
      const mBad = machine();
      failed(
        mBad.run('release', { shell, ...modeOpts, config: { ...(modeOpts.config || {}), ...cfg } }),
        pattern,
      );
      assert.equal(fs.existsSync(path.join(mBad.home, '.surf-devkit')), false, name);
      assert.equal(fs.existsSync(path.join(mBad.home, 'pwned')), false, name);
    }

    // API refusals (403, 429, network error) stop cleanly without touching HOME.
    for (const errCfg of [{ curlApiStatus: 403 }, { curlApiStatus: 429 }, { curlNetworkError: true }]) {
      const mErr = machine();
      failed(
        mErr.run('release', { shell, ...modeOpts, config: { ...(modeOpts.config || {}), ...errCfg } }),
        /try again later, or install gh and run gh auth login/,
      );
      assert.equal(fs.existsSync(path.join(mErr.home, '.surf-devkit')), false);
    }
  });

  eachShell(`CLI anonymous (${label}): verifies install.sh and surf binary via github.mjs + curl`, (shell) => {
    const sh = path.basename(shell);
    const rcName = `.${sh}rc`;
    const installShDigest = sha256Text(FAKE_CLI_INSTALLER);
    const fakeSurfBody = (version) =>
      `#!/bin/sh\n# attested-ref: refs/tags/v${version}\necho "ran-surf $0 $*" >> "$FAKE_LOG"\necho surf version 9.9.9\n`;
    const surf1012Digest = sha256Text(fakeSurfBody('1.0.12'));

    const m = machine();
    ok(m.run('release', {
      shell,
      ...modeOpts,
      config: { ...(modeOpts.config || {}), ...LATEST_CURRENT },
    }));
    m.clearCalls();

    // S5: unreplaced __TAG__ tells the agent to replace it with step 3's tag.
    const unreplaced = m.run('cli', { shell, tag: null, ...modeOpts, config: { ...(modeOpts.config || {}) } });
    failed(unreplaced, /Replace __TAG__ in step 4 with the exact tag printed by step 3/);

    // Reject install.sh when attestation ref is not v1.0.12.
    const wrongRef = m.run('cli', {
      shell,
      tag: 'v' + CURRENT,
      ...modeOpts,
      config: {
        ...(modeOpts.config || {}),
        attestByDigest: { [installShDigest]: slsaFixture(installShDigest, 'refs/tags/v1.0.13') },
      },
    });
    failed(wrongRef, /did not match a Surf CLI build attestation for refs\/tags\/v1\.0\.12/);
    assert.equal(fs.existsSync(SURF_BIN(m)), false);

    // Valid SLSA provenance for install.sh and installed 1.0.12 binary succeeds.
    const validAttest = {
      [installShDigest]: slsaFixture(installShDigest, 'refs/tags/v1.0.12'),
      [surf1012Digest]: slsaFixture(surf1012Digest, 'refs/tags/v1.0.12'),
    };
    const r = m.run('cli', {
      shell,
      tag: 'v' + CURRENT,
      ...modeOpts,
      config: { ...(modeOpts.config || {}), attestByDigest: validAttest },
    });
    ok(r);
    assert.match(r.out, /^Unsigned: checking Surf CLI against GitHub attestations over HTTPS without signature verification\.$/m);
    assert.deepEqual(r.out.match(/^Changed: .*$/gm), [`Changed: the Surf CLI installer edited ~/${rcName}`]);
    assert.match(r.out, /^Surf CLI 1\.0\.12 installed at ~\/\.local\/bin\/surf$/m);
    assert.match(r.out, NOT_ON_PATH);
    assert.deepEqual(ranSurf(m), []);

    // R2b: API refusal (403/429/network) stops immediately (RC=2) and NEVER downloads install.sh.
    for (const errCfg of [{ curlAttestStatus: 403 }, { curlAttestStatus: 429 }, { curlAttestNetworkError: true }]) {
      m.clearCalls();
      const refused = m.run('cli', {
        shell,
        tag: 'v' + CURRENT,
        ...modeOpts,
        config: { ...(modeOpts.config || {}), ...errCfg },
      });
      failed(refused, /try again later, or install gh and run gh auth login/);
      assert.ok(!m.calls().some(c => c.includes('install.sh')), `must not download install.sh on ${JSON.stringify(errCfg)}`);
    }

    // R2b: API refusal on a surf first on PATH outside ~/.local/bin also stops with API refusal, not "not a verified Surf CLI build".
    const other = path.join(m.home, 'other-bin');
    fakeSurf(path.join(other, 'surf'), TAG('1.0.12'));
    m.clearCalls();
    const refusedOther = m.run('cli', {
      shell,
      tag: 'v' + CURRENT,
      pathFirst: [other],
      ...modeOpts,
      config: { ...(modeOpts.config || {}), curlAttestStatus: 429 },
    });
    failed(refusedOther, /try again later, or install gh and run gh auth login/);
    assert.doesNotMatch(refusedOther.err, /not a verified Surf CLI build/);
    assert.ok(!m.calls().some(c => c.includes('install.sh')));
  });
}

test('updater anonymous: installs newer release via curl, sets cli note on success and offline/expired failures, and backs off 1h after refusal', () => {
  const expectedCli = { note: 'gh is not signed in, so the Surf CLI was not checked.' };
  for (const modeOpts of [{ hideGh: true }, { config: { ghNoToken: true } }]) {
    const m = installed(LATEST_V1);
    fakeSurf(SURF_BIN(m), TAG('1.0.12'));
    const res = update(m, {
      from: 'v0.1.0',
      pathFirst: [LOCAL_BIN(m)],
      ...modeOpts,
      config: { ...(modeOpts.config || {}), ...LATEST_CURRENT },
    });
    assert.equal(res.status, 'updated');
    assert.equal(res.tag, 'v' + CURRENT);
    assert.equal('notes' in res, false);
    assert.deepEqual(res.cli, expectedCli);
    assert.equal(JSON.parse(readOr(KIT(m, '.update-check'))).mode, 'unsigned');
    assert.deepEqual(ranSurf(m), []);
    for (const name of ['surf-devkit', 'surf']) {
      assert.equal(JSON.parse(readOr(path.join(skills(m), name, '.surf-devkit.json'))).tag, 'v' + CURRENT);
    }

    // R5: API failure with no prior record returns offline + cli.note.
    for (const errCfg of [
      { curlApiStatus: 403 },
      { curlApiStatus: 429 },
      { curlNetworkError: true },
      { ...LATEST_CURRENT, curlTagStatus: 429 },
      { ...LATEST_CURRENT, curlTagNetworkError: true },
    ]) {
      const mOff = installed(LATEST_V1);
      const off = update(mOff, {
        from: 'v0.1.0',
        ...modeOpts,
        config: { ...(modeOpts.config || {}), ...errCfg },
      });
      assert.equal(off.status, 'offline', JSON.stringify(errCfg));
      assert.equal(off.offline, true, JSON.stringify(errCfg));
      assert.deepEqual(off.cli, expectedCli, JSON.stringify(errCfg));
    }

    // R5: a tag the anonymous API cannot find fails verification and still carries cli.note.
    const mMissing = installed(LATEST_V1);
    const missing = update(mMissing, {
      from: 'v0.1.0',
      ...modeOpts,
      config: { ...(modeOpts.config || {}), ...LATEST_CURRENT, curlTagStatus: 404 },
    });
    assert.equal(missing.status, 'verification-failed');
    assert.deepEqual(missing.cli, expectedCli);

    // R5 + S7: expired record + anonymous 429 keeps verified record, refreshes offline with cli.note, and backs off for 1h.
    const mExp = installed(LATEST_CURRENT);
    const cacheFile = KIT(mExp, '.update-check');
    const first = update(mExp, { from: 'v' + CURRENT, ...modeOpts, config: { ...(modeOpts.config || {}), ...LATEST_CURRENT } });
    assert.equal(first.status, 'current');
    const saved = JSON.parse(readOr(cacheFile));
    write(cacheFile, JSON.stringify({ ...saved, checkedAt: '2000-01-01T00:00:00.000Z' }) + '\n');

    mExp.clearCalls();
    const expiredFail = update(mExp, {
      from: 'v' + CURRENT,
      ...modeOpts,
      config: { ...(modeOpts.config || {}), curlApiStatus: 429 },
    });
    assert.equal(expiredFail.offline, true);
    assert.equal(expiredFail.status, 'current');
    assert.deepEqual(expiredFail.cli, expectedCli);
    assert.ok(mExp.calls().some(c => c.startsWith('curl')));
    const afterRefusal = JSON.parse(readOr(cacheFile));
    assert.deepEqual(afterRefusal.verified, saved.verified);
    assert.ok(typeof afterRefusal.anonymousRefusedAt === 'string');

    // Within 1 hour: backoff skips curl completely, still returns offline + current + cli.note.
    mExp.clearCalls();
    const backedOff = update(mExp, {
      from: 'v' + CURRENT,
      ...modeOpts,
      config: { ...(modeOpts.config || {}), latest: release('v0.3.0'), signed: TAG_OBJECT },
    });
    assert.equal(backedOff.offline, true);
    assert.equal(backedOff.status, 'current');
    assert.deepEqual(backedOff.cli, expectedCli);
    assert.ok(!mExp.calls().some(c => c.startsWith('curl')));

    // 59 minutes after the refusal: still backed off.
    write(cacheFile, JSON.stringify({ ...afterRefusal, anonymousRefusedAt: new Date(Date.now() - 59 * 60_000).toISOString() }) + '\n');
    mExp.clearCalls();
    const stillBackedOff = update(mExp, {
      from: 'v' + CURRENT,
      ...modeOpts,
      config: { ...(modeOpts.config || {}), latest: release('v0.3.0'), signed: TAG_OBJECT },
    });
    assert.equal(stillBackedOff.offline, true);
    assert.ok(!mExp.calls().some(c => c.startsWith('curl')));

    // After 1 hour: anonymous API is called again and updates to v0.3.0.
    write(cacheFile, JSON.stringify({ ...afterRefusal, anonymousRefusedAt: new Date(Date.now() - 3600_001).toISOString() }) + '\n');
    mExp.clearCalls();
    const resumed = update(mExp, {
      from: 'v' + CURRENT,
      ...modeOpts,
      config: { ...(modeOpts.config || {}), latest: release('v0.3.0'), signed: TAG_OBJECT },
    });
    assert.equal(resumed.status, 'updated');
    assert.equal(resumed.tag, 'v0.3.0');
    assert.deepEqual(resumed.cli, expectedCli);
    assert.ok(mExp.calls().some(c => c.startsWith('curl')));
    assert.equal(JSON.parse(readOr(cacheFile)).anonymousRefusedAt, undefined);
  }
});
