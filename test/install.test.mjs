// Runs the shell blocks of INSTALL.md, exactly as written there, against a
// throwaway HOME: a local git "GitHub" holding v0.1.0 and v0.2.0, and fake
// gh, curl, npm, skills, claude and codex that accept only the arguments the
// runbook uses and log every call. Real git and node do the rest, so a block
// that skips a check, keeps going after one fails, or touches an install it
// does not own fails here. Nothing reaches the network or the real home.
//
// Run: node --test test/install.test.mjs

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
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
  prereq: block('gh auth status'),
  release: block('releases/latest'),
  cli: block('surf-cli'),
  claude: block('claude plugin list --json'),
  codex: block('codex plugin list --json'),
  skills: block('skills@1.10.1'),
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
const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback);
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
  '.claude-plugin/marketplace.json': JSON.stringify({ name: 'surf-devkit', plugins: [{ name: 'surf-devkit', source: './', version }] }),
  'skills/surf/SKILL.md': `---\nname: surf\nmetadata:\n  version: "${version}"\n---\n\n# surf\n`,
  'skills/surf-app/SKILL.md': `---\nname: surf-app\nmetadata:\n  version: "${version}"\n---\n\n# surf-app\n`,
});
git(REMOTE, 'init', '-q', '-b', 'main');
for (const version of ['0.1.0', '0.2.0']) {
  for (const [rel, text] of Object.entries(kitFiles(version))) write(path.join(REMOTE, rel), text);
  git(REMOTE, 'add', '-A');
  git(REMOTE, 'commit', '-qm', `release ${version}`);
  git(REMOTE, 'tag', '-a', `v${version}`, '-m', `v${version}`);
}
const TAG_OBJECT = { 'v0.1.0': git(REMOTE, 'rev-parse', 'refs/tags/v0.1.0'), 'v0.2.0': git(REMOTE, 'rev-parse', 'refs/tags/v0.2.0') };
const release = (tag, fields = {}) => ({ tag_name: tag, draft: false, prerelease: false, immutable: true, ...fields });

// Fakes. Each one reads its scenario from FAKE_CONFIG (JSON), keeps its state
// in the throwaway HOME and appends "<tool> <args>" to FAKE_LOG.
const FAKE_HEAD = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2), line = args.join(' ');
const config = JSON.parse(process.env.FAKE_CONFIG || '{}');
const HOME = process.env.HOME;
fs.appendFileSync(process.env.FAKE_LOG, path.basename(process.argv[1]) + ' ' + line + '\\n');
const fail = (message, code = 1) => { process.stderr.write(message + '\\n'); process.exit(code); };
const unexpected = () => fail('fake: unexpected call: ' + line, 99);
const load = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback);
const save = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const kitVersion = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin/plugin.json'), 'utf8')).version;
`;

const JQ = 'select(.draft == false and .prerelease == false and .immutable == true) | .tag_name';
const SIGNED_QUERY = '.verificationResult.statement.subject[0].digest.sha1';
const ATTEST =
  'attestation verify install.sh --repo asksurf-ai/surf-cli --signer-workflow asksurf-ai/surf-cli/.github/workflows/release.yml --source-ref refs/tags/v1.0.12 --deny-self-hosted-runners';

// Like surf-cli v1.0.12's install.sh (cmd/surf/install.go, installBinary and
// addToPath): puts surf in ~/.local/bin and, when PATH does not contain that
// folder, appends it to ~/.zshrc or ~/.bashrc as picked by $SHELL (other shells:
// no change) unless the file already names it.
const FAKE_CLI_INSTALLER = String.raw`set -eu
[ "$1" = v1.0.12 ] || exit 98
BIN="$HOME/.local/bin"
mkdir -p "$BIN"
rm -f "$BIN/surf"
printf '#!/bin/sh
echo surf version 1.0.12
' > "$BIN/surf"
chmod +x "$BIN/surf"
case "$PATH" in *"$BIN"*) exit 0 ;; esac
case "$SHELL" in */zsh) RC="$HOME/.zshrc" ;; */bash) RC="$HOME/.bashrc" ;; *) exit 0 ;; esac
if [ -f "$RC" ] && grep -Fq "$BIN" "$RC"; then exit 0; fi
printf '
# surf CLI
export PATH="%s:$PATH"
' "$BIN" >> "$RC"
`;

const FAKES = {
  gh: `${FAKE_HEAD}
if (line === 'auth status') process.exit(config.ghSignedOut ? 1 : 0);
if (line === ${JSON.stringify(`api repos/asksurf-ai/surf-devkit/releases/latest --jq ${JQ}`)}) {
  const r = config.latest;
  if (!r) fail('gh: Not Found (HTTP 404)');
  if (!r.draft && !r.prerelease && r.immutable === true) console.log(r.tag_name);
  process.exit(0);
}
const verify = /^release verify (\\S+) --repo asksurf-ai\\/surf-devkit --format json -q (.+)$/.exec(line);
if (verify && verify[2] === ${JSON.stringify(SIGNED_QUERY)}) {
  const signed = (config.signed || {})[verify[1]];
  if (!signed) fail('gh: release verification failed');
  console.log(signed);
  process.exit(0);
}
if (line === ${JSON.stringify(ATTEST)}) {
  if (!fs.existsSync('install.sh')) fail('no install.sh here', 99);
  process.exit(config.attestFails ? 1 : 0);
}
unexpected();
`,
  curl: `${FAKE_HEAD}
if (line !== '-fsSLO https://github.com/asksurf-ai/surf-cli/releases/download/v1.0.12/install.sh') unexpected();
fs.writeFileSync('install.sh', ${JSON.stringify(FAKE_CLI_INSTALLER)});
`,
  npm: `${FAKE_HEAD}
if (line === 'install --registry=https://registry.npmjs.org/ --ignore-scripts --no-audit --no-fund skills@1.10.1') {
  if (!fs.existsSync('package.json')) fail('no package.json here', 99);
  fs.mkdirSync('node_modules/.bin', { recursive: true });
  fs.copyFileSync(path.join(HOME, '.fake-skills', 'skills'), 'node_modules/.bin/skills');
  fs.chmodSync('node_modules/.bin/skills', 0o755);
} else if (line === 'audit signatures --registry=https://registry.npmjs.org/') {
  if (config.auditFails) fail('1 package has an invalid registry signature');
} else unexpected();
`,
  // Like skills@1.10.1 with -g (checked by running it in a throwaway HOME): a
  // copy in ~/.agents/skills for Cursor and only in ~/.gemini/config/skills for
  // Antigravity, plus a lock entry naming the source in ~/.agents/.skill-lock.json,
  // or $XDG_STATE_HOME/skills/.skill-lock.json when XDG_STATE_HOME is set.
  skills: `${FAKE_HEAD}
const m = /^add (\\S+) -g -a (cursor|antigravity) -y$/.exec(line);
if (!m || process.env.DISABLE_TELEMETRY !== '1' || process.env.DO_NOT_TRACK !== '1') unexpected();
const target = path.join(HOME, m[2] === 'cursor' ? '.agents/skills' : '.gemini/config/skills');
const lockFile = process.env.XDG_STATE_HOME
  ? path.join(process.env.XDG_STATE_HOME, 'skills/.skill-lock.json')
  : path.join(HOME, '.agents/.skill-lock.json');
fs.mkdirSync(path.dirname(lockFile), { recursive: true });
const lock = load(lockFile, { version: 3, skills: {} });
for (const skill of fs.readdirSync(path.join(m[1], 'skills'))) {
  fs.rmSync(path.join(target, skill), { recursive: true, force: true });
  fs.cpSync(path.join(m[1], 'skills', skill), path.join(target, skill), { recursive: true });
  lock.skills[skill] = { source: m[1], sourceType: 'local' };
}
save(lockFile, lock);
`,
  // Like Claude Code: a directory marketplace is read when added or updated;
  // install and update use that snapshot.
  claude: `${FAKE_HEAD}
const file = path.join(HOME, '.fake-claude.json');
const state = load(file, { markets: [], plugins: [] });
const market = state.markets.find((m) => m.name === 'surf-devkit');
const plugin = state.plugins.find((p) => p.id === 'surf-devkit@surf-devkit');
const other = { id: 'private-tool@acme', version: '2.0.0', scope: 'user', enabled: true };
if (line === 'plugin list --json') {
  console.log(JSON.stringify([other, ...state.plugins]));
  if (config.listFails) process.exit(1);
} else if (line === 'plugin marketplace list --json') console.log(JSON.stringify(state.markets));
else if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'add' && args.length === 4) {
  if (market) fail('marketplace exists');
  state.markets.push({ name: 'surf-devkit', source: 'directory', path: args[3], snapshot: kitVersion(args[3]) });
} else if (line === 'plugin marketplace update surf-devkit') {
  if (!market) fail('no such marketplace');
  market.snapshot = kitVersion(market.path);
} else if (line === 'plugin install surf-devkit@surf-devkit') {
  if (!market || plugin) fail('cannot install');
  state.plugins.push({ id: 'surf-devkit@surf-devkit', version: market.snapshot, scope: 'user', enabled: true });
} else if (line === 'plugin update surf-devkit@surf-devkit') {
  if (!plugin) fail('not installed');
  plugin.version = market.snapshot;
} else if (line === 'plugin details surf-devkit@surf-devkit') {
  if (!plugin) fail('not installed');
  console.log('surf-devkit ' + plugin.version + '\\n  Skills (2)  surf, surf-app');
} else unexpected();
save(file, state);
`,
  // Like Codex: a local marketplace is read live; plugin add (re)installs into the cache.
  codex: `${FAKE_HEAD}
const file = path.join(HOME, '.fake-codex.json');
const state = load(file, { markets: [], plugins: [] });
const market = state.markets.find((m) => m.name === 'surf-devkit');
if (line === 'plugin list --json') {
  console.log(JSON.stringify({ installed: state.plugins }));
  if (config.listFails) process.exit(1);
} else if (line === 'plugin marketplace list --json') console.log(JSON.stringify({ marketplaces: state.markets }));
else if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'add' && args.length === 4) {
  if (market) fail('marketplace exists');
  state.markets.push({ name: 'surf-devkit', root: args[3], marketplaceSource: { sourceType: 'local', source: args[3] } });
} else if (line === 'plugin add surf-devkit@surf-devkit') {
  if (!market) fail('no such marketplace');
  const version = kitVersion(market.root);
  fs.cpSync(path.join(market.root, 'skills'), path.join(HOME, '.codex/plugins/cache/surf-devkit/surf-devkit', version, 'skills'), { recursive: true });
  state.plugins = state.plugins.filter((p) => p.pluginId !== 'surf-devkit@surf-devkit');
  state.plugins.push({ pluginId: 'surf-devkit@surf-devkit', version, installed: true, enabled: true });
} else unexpected();
save(file, state);
`,
};

// A fresh machine: throwaway HOME whose git config sends the GitHub URL to REMOTE.
function machine() {
  const home = tempDir('surf-devkit-home');
  const bin = path.join(home, '.fake-bin');
  // The fake skills installer is not on PATH: the fake npm install copies it into node_modules.
  for (const [name, source] of Object.entries(FAKES)) write(path.join(name === 'skills' ? path.join(home, '.fake-skills') : bin, name), source, 0o755);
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
  return {
    home,
    calls: () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean),
    clearCalls: () => write(log, ''),
    // pathFirst: folders put before the fakes on PATH. extraEnv: e.g. XDG_STATE_HOME.
    // SHELL is the shell running the block unless loginShell says otherwise.
    run(step, { config = {}, tag = 'v0.1.0', agent = 'cursor', shell = '/bin/bash', loginShell = shell, pathFirst = [], extraEnv = {} } = {}) {
      const script = STEPS[step].replaceAll('__TAG__', tag).replaceAll('__AGENT__', agent);
      const args = shell.endsWith('zsh') ? ['-f', '-c', script] : ['--norc', '--noprofile', '-c', script];
      const runEnv = { ...env, ...extraEnv, PATH: [...pathFirst, env.PATH].join(':'), SHELL: loginShell, FAKE_CONFIG: JSON.stringify(config) };
      const r = spawnSync(shell, args, { cwd: home, env: runEnv, encoding: 'utf8' });
      return { code: r.status, out: r.stdout, err: r.stderr };
    },
  };
}

const LATEST_V1 = { latest: release('v0.1.0'), signed: { ...TAG_OBJECT } };
const LATEST_V2 = { latest: release('v0.2.0'), signed: { ...TAG_OBJECT } };
const KIT = (m) => path.join(m.home, '.surf-devkit/surf-devkit');
const kitHead = (m) => git(KIT(m), 'rev-parse', 'HEAD');
const commitOf = (tag) => git(REMOTE, 'rev-parse', `refs/tags/${tag}^{commit}`);
const ok = (r) => assert.equal(r.code, 0, `exit ${r.code}\n${r.out}\n${r.err}`);
const failed = (r, pattern) => {
  assert.notEqual(r.code, 0, `expected a failure\n${r.out}`);
  assert.match(r.err, pattern);
};

test('prerequisites: a gh that is not signed in stops the run', () => {
  const m = machine();
  failed(m.run('prereq', { config: { ghSignedOut: true } }), /gh is not signed in/);
  ok(m.run('prereq'));
});

test('release: picks the latest signed release and checks out its commit', () => {
  const m = machine();
  const r = m.run('release', { config: LATEST_V2 });
  ok(r);
  assert.match(r.out, /Surf Dev Kit v0\.2\.0 verified/);
  assert.equal(kitHead(m), commitOf('v0.2.0'));
});

for (const [name, config, pattern] of [
  ['no release published', { signed: TAG_OBJECT }, /Not Found/],
  ['latest is a draft', { latest: release('v0.2.0', { draft: true }), signed: TAG_OBJECT }, /No published, immutable/],
  ['latest is a prerelease', { latest: release('v0.2.0', { prerelease: true }), signed: TAG_OBJECT }, /No published, immutable/],
  ['latest is not immutable', { latest: release('v0.2.0', { immutable: false }), signed: TAG_OBJECT }, /No published, immutable/],
  ['tag is not vX.Y.Z', { latest: release('v0.2.0-rc.1'), signed: TAG_OBJECT }, /No published, immutable/],
  ['signature check fails', { latest: release('v0.2.0'), signed: {} }, /verification failed/],
  ['tag is not the signed object', { latest: release('v0.2.0'), signed: { 'v0.2.0': TAG_OBJECT['v0.1.0'] } }, /not the signed release/],
]) {
  test(`release: stops without touching HOME when ${name}`, () => {
    const m = machine();
    failed(m.run('release', { config }), pattern);
    assert.equal(fs.existsSync(path.join(m.home, '.surf-devkit')), false);
  });
}

test('release: an existing clone gets a newer tag only after it is verified, and keeps its files', () => {
  const m = machine();
  ok(m.run('release', { config: LATEST_V1 }));
  failed(m.run('release', { config: { latest: release('v0.2.0'), signed: { 'v0.2.0': TAG_OBJECT['v0.1.0'] } } }), /not the signed release/);
  assert.equal(kitHead(m), commitOf('v0.1.0'));
  assert.throws(() => git(KIT(m), 'rev-parse', '-q', '--verify', 'refs/tags/v0.2.0'), 'an unverified tag must not be kept');
  ok(m.run('release', { config: LATEST_V2 }));
  assert.equal(git(KIT(m), 'rev-parse', 'refs/tags/v0.2.0'), TAG_OBJECT['v0.2.0']);
  // The files move in step 5, after the host's checks.
  assert.equal(kitHead(m), commitOf('v0.1.0'));
});

test('release: never moves a clone back to an older release or past local changes', () => {
  const m = machine();
  ok(m.run('release', { config: LATEST_V2 }));
  failed(m.run('release', { config: LATEST_V1 }), /newer than the latest release/);
  assert.equal(kitHead(m), commitOf('v0.2.0'));
  fs.appendFileSync(path.join(KIT(m), 'skills/surf/SKILL.md'), 'edited\n');
  failed(m.run('release', { config: LATEST_V2 }), /local changes/);
});

const SURF_BIN = (m) => path.join(m.home, '.local/bin/surf');
const LOCAL_BIN = (m) => path.join(m.home, '.local/bin');
const SHELLS = ['/bin/bash', ZSH].filter(Boolean);
const fakeSurf = (file, version) => write(file, `#!/bin/sh\necho surf version ${version}\n`, 0o755);
const readOr = (file, fallback = '') => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : fallback);

for (const shell of SHELLS) {
  const sh = path.basename(shell);

  test(`CLI (${sh}): installs 1.0.12 only after the attestation check; the installer adds ~/.local/bin to the shell's rc file`, () => {
    const m = machine();
    const rc = path.join(m.home, `.${sh}rc`);
    assert.notEqual(m.run('cli', { shell, config: { attestFails: true } }).code, 0);
    assert.equal(fs.existsSync(SURF_BIN(m)), false);
    const r = m.run('cli', { shell });
    ok(r);
    assert.equal(execFileSync(SURF_BIN(m), ['--version'], { encoding: 'utf8' }).trim(), 'surf version 1.0.12');
    assert.match(readOr(rc), new RegExp(`export PATH="${LOCAL_BIN(m)}:`));
    assert.match(r.out, /^PATH: the Surf CLI installer added ~\/\.local\/bin to .*rc; surf is found in new terminals$/m);
    // A second run finds the same surf through the rc file and changes nothing.
    m.clearCalls();
    const again = m.run('cli', { shell });
    ok(again);
    assert.match(again.out, /^PATH: .*rc already adds ~\/\.local\/bin/m);
    assert.ok(!m.calls().some((c) => c.startsWith('curl')));
  });

  test(`CLI (${sh}): stops when the installed surf would not be found (no rc file the installer knows)`, () => {
    const m = machine();
    failed(m.run('cli', { shell, loginShell: '/bin/sh' }), /~\/\.local\/bin is not on PATH/);
    assert.equal(execFileSync(SURF_BIN(m), ['--version'], { encoding: 'utf8' }).trim(), 'surf version 1.0.12');
  });

  test(`CLI (${sh}): an older surf first on PATH outside ~/.local/bin stops the run, even with a newer one in ~/.local/bin`, () => {
    const m = machine();
    const other = path.join(m.home, 'other-bin');
    fakeSurf(path.join(other, 'surf'), '1.0.11');
    fakeSurf(SURF_BIN(m), '1.0.13');
    write(path.join(m.home, `.${sh}rc`), `export PATH="${LOCAL_BIN(m)}:$PATH"\n`);
    failed(m.run('cli', { shell, pathFirst: [other] }), /surf 1\.0\.11 at .*other-bin\/surf is older than 1\.0\.12 and comes first on PATH/);
    assert.equal(readOr(path.join(other, 'surf')), '#!/bin/sh\necho surf version 1.0.11\n');
    assert.ok(!m.calls().some((c) => c.startsWith('curl')));
  });

  test(`CLI (${sh}): updates an older ~/.local/bin/surf that is first on PATH, and checks the one PATH finds`, () => {
    const m = machine();
    fakeSurf(SURF_BIN(m), '1.0.11');
    const r = m.run('cli', { shell, pathFirst: [LOCAL_BIN(m)] });
    ok(r);
    assert.match(r.out, /^Surf CLI 1\.0\.12 at .*\.local\/bin\/surf$/m);
    assert.equal(fs.existsSync(path.join(m.home, `.${sh}rc`)), false, 'PATH already had ~/.local/bin: no rc change');
  });

  test(`CLI (${sh}): keeps 1.0.12 or newer on PATH; never replaces a surf it cannot read`, () => {
    for (const [body, expected] of [
      ['echo surf version 1.0.13', /Surf CLI 1\.0\.13 at /],
      ['[ "$1" = version ] && echo surf 1.0.12 || exit 2', /Surf CLI 1\.0\.12 at /],
      ['echo something else', null],
      ['exit 1', null],
    ]) {
      const m = machine();
      write(SURF_BIN(m), `#!/bin/sh\n${body}\n`, 0o755);
      const before = fs.readFileSync(SURF_BIN(m), 'utf8');
      const r = m.run('cli', { shell, pathFirst: [LOCAL_BIN(m)] });
      if (expected) {
        ok(r);
        assert.match(r.out, expected);
      } else failed(r, /Cannot read the version/);
      assert.equal(fs.readFileSync(SURF_BIN(m), 'utf8'), before);
      assert.ok(!m.calls().some((c) => c.startsWith('curl')));
    }
  });
}

test('host blocks refuse a clone that does not hold the tag they were given', () => {
  const m = machine();
  ok(m.run('release', { config: LATEST_V1 }));
  for (const step of ['claude', 'codex', 'skills']) {
    failed(m.run(step, { tag: 'v0.2.0' }), /has no verified v0\.2\.0/);
    failed(m.run(step, { tag: '__TAG__' }), /Replace __TAG__/);
  }
  assert.deepEqual(m.calls().filter((c) => /^(claude|codex|npm)/.test(c)), []);
});

// Install v0.1.0, run again (nothing to do), then upgrade to v0.2.0.
const SKILLS_CALLS = ['npm install', 'npm audit signatures', 'skills add'];
const SKILL_DIR = { cursor: '.agents/skills', antigravity: '.gemini/config/skills' };
const HOSTS = [
  { step: 'claude', agent: 'claude', install: ['claude plugin marketplace add', 'claude plugin install'], update: ['claude plugin marketplace update', 'claude plugin update'] },
  { step: 'codex', agent: 'codex', install: ['codex plugin marketplace add', 'codex plugin add'], update: ['codex plugin add'] },
  { step: 'skills', agent: 'cursor', install: SKILLS_CALLS, update: SKILLS_CALLS, shells: SHELLS },
  { step: 'skills', agent: 'antigravity', install: SKILLS_CALLS, update: SKILLS_CALLS, shells: SHELLS },
];
const installedVersion = (m, host) => {
  if (host.step === 'claude') return readJson(path.join(m.home, '.fake-claude.json')).plugins[0].version;
  if (host.step === 'codex') return readJson(path.join(m.home, '.fake-codex.json')).plugins[0].version;
  const dir = path.join(m.home, SKILL_DIR[host.agent]);
  const versions = new Set(['surf', 'surf-app'].map((skill) => /version: "(.+)"/.exec(fs.readFileSync(path.join(dir, skill, 'SKILL.md'), 'utf8'))[1]));
  assert.equal(versions.size, 1);
  return [...versions][0];
};
// Calls that can change the machine (everything but listing and verifying).
const writes = (m) => m.calls().filter((c) => !/ list --json$|^gh |details/.test(c));
const assertCalls = (m, prefixes) => {
  const calls = writes(m);
  assert.equal(calls.length, prefixes.length, calls.join('\n'));
  prefixes.forEach((prefix, i) => assert.ok(calls[i].startsWith(prefix), `${calls[i]} should start with ${prefix}`));
};

for (const host of HOSTS) {
  for (const shell of host.shells || ['/bin/bash']) {
    test(`${host.agent} (${path.basename(shell)}): installs, skips when current, upgrades 0.1.0 to 0.2.0`, () => {
      const m = machine();
      const opts = { agent: host.agent, shell };
      ok(m.run('release', { config: LATEST_V1, shell }));
      m.clearCalls();
      const first = m.run(host.step, { ...opts, tag: 'v0.1.0' });
      ok(first);
      assert.match(first.out, /was (add|install), now 0\.1\.0/);
      assertCalls(m, host.install);
      assert.equal(installedVersion(m, host), '0.1.0');

      m.clearCalls();
      const again = m.run(host.step, { ...opts, tag: 'v0.1.0' });
      ok(again);
      assert.match(again.out, /was current, now 0\.1\.0/);
      assertCalls(m, []);

      ok(m.run('release', { config: LATEST_V2, shell }));
      assert.equal(kitHead(m), commitOf('v0.1.0'));
      m.clearCalls();
      const upgrade = m.run(host.step, { ...opts, tag: 'v0.2.0' });
      ok(upgrade);
      assert.match(upgrade.out, /was update, now 0\.2\.0/);
      assertCalls(m, host.update);
      assert.equal(installedVersion(m, host), '0.2.0');
      assert.equal(kitHead(m), commitOf('v0.2.0'));
    });
  }
}

test('antigravity: the skills land only in ~/.gemini/config/skills', () => {
  const m = machine();
  ok(m.run('release', { config: LATEST_V1 }));
  ok(m.run('skills', { agent: 'antigravity' }));
  assert.equal(fs.existsSync(path.join(m.home, '.agents/skills')), false);
  assert.equal(installedVersion(m, { step: 'skills', agent: 'antigravity' }), '0.1.0');
});

test('skills: with XDG_STATE_HOME set, the lock file is read where skills@1.10.1 writes it', () => {
  const m = machine();
  const extraEnv = { XDG_STATE_HOME: path.join(m.home, '.state') };
  ok(m.run('release', { config: LATEST_V1 }));
  ok(m.run('skills', { extraEnv }));
  assert.ok(fs.existsSync(path.join(m.home, '.state/skills/.skill-lock.json')));
  assert.equal(fs.existsSync(path.join(m.home, '.agents/.skill-lock.json')), false);
  m.clearCalls();
  assert.match(m.run('skills', { extraEnv }).out, /was current, now 0\.1\.0/);
  editJson(path.join(m.home, '.state/skills/.skill-lock.json'), (lock) => (lock.skills.surf.source = 'someone/skills'));
  failed(m.run('skills', { extraEnv }), /another source/);
  assertCalls(m, []);
});

// Installs this runbook does not own, or must not change, are left alone, and so
// is the kit's checkout: it stays at the old tag.
function editJson(file, edit) {
  const value = readJson(file);
  edit(value);
  fs.writeFileSync(file, JSON.stringify(value));
}
const codexSkill = (m, version) => path.join(m.home, '.codex/plugins/cache/surf-devkit/surf-devkit', version, 'skills/surf/SKILL.md');
const PROTECTED = [
  ['claude', 'a disabled plugin', /disabled/, (m) => editJson(path.join(m.home, '.fake-claude.json'), (s) => (s.plugins[0].enabled = false))],
  ['claude', 'a plugin newer than the latest release', /0\.3\.0 is newer than the latest release 0\.2\.0/, (m) => editJson(path.join(m.home, '.fake-claude.json'), (s) => (s.plugins[0].version = '0.3.0'))],
  ['claude', 'a surf-devkit marketplace from GitHub', /another source/, (m) => editJson(path.join(m.home, '.fake-claude.json'), (s) => (s.markets[0] = { name: 'surf-devkit', source: 'github', repo: 'someone/surf-devkit' }))],
  ['codex', 'a disabled plugin', /disabled/, (m) => editJson(path.join(m.home, '.fake-codex.json'), (s) => (s.plugins[0].enabled = false))],
  ['codex', 'a plugin newer than the latest release', /0\.3\.0 is newer than the latest release 0\.2\.0/, (m) => editJson(path.join(m.home, '.fake-codex.json'), (s) => (s.plugins[0].version = '0.3.0'))],
  ['codex', 'a marketplace from another folder', /another source/, (m) => editJson(path.join(m.home, '.fake-codex.json'), (s) => (s.markets[0].marketplaceSource.source = '/elsewhere'))],
  ['codex', 'a cached skill edited after install', /differs from the v0\.1\.0 release/, (m) => fs.appendFileSync(codexSkill(m, '0.1.0'), 'edited\n')],
  ['codex', 'an extra file in the cached skills', /differs from the v0\.1\.0 release/, (m) => write(path.join(path.dirname(codexSkill(m, '0.1.0')), 'extra.md'), 'x')],
  ['skills', 'skills from another source', /another source/, (m) => editJson(path.join(m.home, '.agents/.skill-lock.json'), (s) => (s.skills.surf.source = 'someone/skills'))],
  ['skills', 'a skill edited after install', /differs from the v0\.1\.0 release/, (m) => fs.appendFileSync(path.join(m.home, '.agents/skills/surf/SKILL.md'), 'edited\n')],
  ['skills', 'a skill newer than the latest release', /0\.3\.0, newer than the latest release 0\.2\.0/, (m) => {
    const file = path.join(m.home, '.agents/skills/surf/SKILL.md');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"0.1.0"', '"0.3.0"'));
  }],
];
for (const [step, name, pattern, arrange] of PROTECTED) {
  test(`${step}: leaves ${name} and the kit's checkout alone on the upgrade run`, () => {
    const m = machine();
    ok(m.run('release', { config: LATEST_V1 }));
    ok(m.run(step, { tag: 'v0.1.0' }));
    arrange(m);
    ok(m.run('release', { config: LATEST_V2 }));
    m.clearCalls();
    failed(m.run(step, { tag: 'v0.2.0' }), pattern);
    assertCalls(m, []);
    assert.equal(kitHead(m), commitOf('v0.1.0'));
  });
}

test('codex: a cached skill edited after install is caught on a same-version run too', () => {
  const m = machine();
  ok(m.run('release', { config: LATEST_V1 }));
  ok(m.run('codex'));
  fs.appendFileSync(codexSkill(m, '0.1.0'), 'edited\n');
  m.clearCalls();
  failed(m.run('codex'), /differs from the v0\.1\.0 release/);
  assertCalls(m, []);
});

// In bash, `VAR=$(cmd)` inside a function run through $(...) does not stop on a
// failing cmd under set -e; the block must stop anyway, in both shells.
for (const step of ['claude', 'codex']) {
  for (const shell of SHELLS) {
    test(`${step} (${path.basename(shell)}): a plugin list that prints JSON but fails stops the block`, () => {
      const m = machine();
      ok(m.run('release', { config: LATEST_V1, shell }));
      m.clearCalls();
      const r = m.run(step, { shell, config: { listFails: true } });
      assert.notEqual(r.code, 0, r.out);
      assertCalls(m, []);
      assert.equal(fs.existsSync(path.join(m.home, step === 'claude' ? '.fake-claude.json' : '.fake-codex.json')), false);
    });
  }
}

test('skills: a skill folder with no lock entry is not overwritten', () => {
  const m = machine();
  ok(m.run('release', { config: LATEST_V1 }));
  write(path.join(m.home, '.agents/skills/surf/SKILL.md'), '---\nname: surf\n---\nmine\n');
  failed(m.run('skills', { tag: 'v0.1.0' }), /another source/);
  assert.equal(fs.readFileSync(path.join(m.home, '.agents/skills/surf/SKILL.md'), 'utf8'), '---\nname: surf\n---\nmine\n');
  assertCalls(m, []);
});

test('skills: a failed npm signature check installs nothing', () => {
  const m = machine();
  ok(m.run('release', { config: LATEST_V1 }));
  failed(m.run('skills', { tag: 'v0.1.0', config: { auditFails: true } }), /invalid registry signature/);
  assert.equal(fs.existsSync(path.join(m.home, '.agents/skills')), false);
  assert.ok(!m.calls().some((c) => c.startsWith('skills')));
});
