// Checks that the agent-facing parts of the kit agree with each other:
// the skills that ship, what the two skills must (and must not) say,
// and the Claude Code / Codex plugin manifests.
//
// Run: node --test test/agents.test.mjs

import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { TEMPLATE_ROUTES } from '../scripts/app-contract.mjs';
import { DEFAULT_TEMPLATE, TEMPLATE_NAMES } from '../scripts/lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_NAME = 'surf-devkit';
const SHIPPED_SKILLS = ['surf', 'surf-app'];
const MIN_CLI_VERSION = '1.0.12';
const SCAFFOLDER = 'bin/create-surf-app.mjs';

function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function readJson(rel) {
  return JSON.parse(readText(rel));
}

// Minimal frontmatter reader: SKILL.md files here use only `key: value`
// lines and one folded `description: >-` block.
function parseSkill(rel) {
  const text = readText(rel);
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(match, `${rel} must start with a --- frontmatter block`);
  const fields = {};
  let foldedKey = null;
  for (const line of match[1].split('\n')) {
    const keyLine = /^([a-z][a-z0-9_-]*):\s*(.*)$/.exec(line);
    if (keyLine) {
      const [, key, value] = keyLine;
      foldedKey = value === '>-' || value === '>' ? key : null;
      fields[key] = foldedKey ? '' : value.replace(/^"(.*)"$/, '$1');
    } else if (foldedKey && line.startsWith('  ')) {
      fields[foldedKey] = `${fields[foldedKey]} ${line.trim()}`.trim();
    }
  }
  return { fields, body: match[2], text };
}

// Contents of every ```sh and ```bash fence in a Markdown text.
function shellBlocks(text) {
  return [...text.matchAll(/```(?:sh|bash)\n([\s\S]*?)```/g)].map((m) => m[1]);
}

const DIST_DOCS = ['skills/surf/SKILL.md', 'skills/surf-app/SKILL.md', 'docs/agents.md'];
const pluginVersion = readJson('.claude-plugin/plugin.json').version;

test('the kit ships exactly the surf and surf-app skills', () => {
  const dirs = fs
    .readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(dirs, [...SHIPPED_SKILLS].sort());
});

test('each skill has valid Agent Skills frontmatter', () => {
  for (const name of SHIPPED_SKILLS) {
    const { fields, body } = parseSkill(`skills/${name}/SKILL.md`);
    assert.equal(fields.name, name, `skills/${name}: frontmatter name must match its folder`);
    assert.match(fields.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(fields.description.length >= 80, `skills/${name}: description is too short to trigger well`);
    assert.ok(fields.description.length <= 1024, `skills/${name}: description exceeds 1024 characters`);
    assert.ok(body.split('\n').length < 500, `skills/${name}: keep SKILL.md under 500 lines`);
  }
});

test('relative links in the skills and docs point at files that exist', () => {
  const files = [...SHIPPED_SKILLS.map((name) => `skills/${name}/SKILL.md`), 'docs/agents.md'];
  for (const rel of files) {
    for (const [, target] of readText(rel).matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/.test(target)) continue; // URLs
      const resolved = path.resolve(ROOT, path.dirname(rel), target);
      assert.ok(fs.existsSync(resolved), `${rel} links to missing ${target}`);
    }
  }
});

test('surf skill: requires CLI 1.0.12+ and carries the BTC acceptance call', () => {
  const { body } = parseSkill('skills/surf/SKILL.md');
  assert.equal(readSkillMetadataVersion('skills/surf/SKILL.md'), pluginVersion);
  assert.ok(body.includes(`${MIN_CLI_VERSION}`), 'surf skill must state the minimum CLI version');
  assert.ok(body.includes('surf market-price --symbol BTC'), 'surf skill must keep the acceptance call');
});

test('surf skill: no retired or platform-only commands', () => {
  const { body } = parseSkill('skills/surf/SKILL.md');
  // The synchronous `surf onchain-sql` command is retired (HTTP 410); only the job,
  // preflight and structured-query commands remain.
  const retired = body.match(/onchain-sql(?!-job-(create|get|results|cancel)|-preflight)/g);
  assert.equal(retired, null, 'surf skill mentions the retired onchain-sql command');
  assert.doesNotMatch(body, /portfolio-wallets/, 'portfolio-wallets needs a hosted session');
  assert.doesNotMatch(body, /surf-skills\b/, 'updates come from surf-devkit, not the old skills repo');
});

test('surf skill: covers async SQL, catalog, equities and Hyperliquid', () => {
  const { body } = parseSkill('skills/surf/SKILL.md');
  for (const command of [
    'surf catalog search',
    'surf onchain-sql-job-create',
    'surf onchain-sql-job-get',
    'surf onchain-sql-job-results',
    'surf equity-meta',
    'surf equity-overview',
    'surf hyperliquid-performance',
    'surf hyperliquid-fills',
  ]) {
    assert.ok(body.includes(command), `surf skill should document ${command}`);
  }
});

test('surf skill: keys stay out of the chat and 401/402 are not retried', () => {
  const { body } = parseSkill('skills/surf/SKILL.md');
  assert.match(body, /30 (free )?credits/i, 'state the anonymous daily allowance');
  assert.match(body, /401[\s\S]{0,200}402|402[\s\S]{0,200}401/, 'name both 401 and 402');
  assert.match(body, /do not retry|don't retry|never retry/i);
  assert.match(body, /never ask (the user )?(for|to paste)/i);
  assert.doesNotMatch(body, /surf auth --api-key\s+(sk|surf)[-_][A-Za-z0-9]/, 'no key-shaped example values');
});

test('surf-app skill: one fixed scaffolder entry, pinned to this release', () => {
  const { body } = parseSkill('skills/surf-app/SKILL.md');
  assert.ok(body.includes(SCAFFOLDER), 'surf-app must use the fixed scaffolder path');
  // Every pinned clone of the kit must use the tag of this plugin version.
  const tags = [...body.matchAll(/(?:--branch|VERSION=)\s*"?(v[0-9][^\s`"]*)/g)].map((m) => m[1]);
  assert.ok(tags.length > 0, 'surf-app must describe a pinned git clone fallback');
  for (const tag of tags) assert.equal(tag, `v${pluginVersion}`);
  assert.ok(body.includes('github.com/asksurf-ai/surf-devkit'));
});

test('surf-app skill: the fallback clone pins the tag of package.json "version", never main', () => {
  const { body } = parseSkill('skills/surf-app/SKILL.md');
  const pinned = /^VERSION=(v\S+)$/m.exec(body)?.[1];
  assert.equal(pinned, `v${readJson('package.json').version}`);
  assert.doesNotMatch(body, /--branch\s+"?main\b|surf-devkit\/(blob|raw|tree)\/main\b/);
});

// Each skill runs the update check of the release folder it shipped in; a stale
// tag would run an older release's checker, or none at all.
test('both skills run the same update check, from the release folder of package.json "version"', () => {
  const sections = SHIPPED_SKILLS.map((name) => /^## Update check[\s\S]*?(?=^## )/m.exec(parseSkill(`skills/${name}/SKILL.md`).body)?.[0]);
  assert.ok(sections[0], 'surf skill has no update check section');
  assert.equal(sections[1], sections[0]);
  const commands = shellBlocks(sections[0]);
  assert.deepEqual(commands, [`CHECK="$HOME/.surf-devkit/v${readJson('package.json').version}/bin/surf-devkit-update.mjs"; if [ -f "$CHECK" ]; then node "$CHECK"; fi\n`]);
  assert.ok(fs.existsSync(path.join(ROOT, 'bin/surf-devkit-update.mjs')));
});

test('surf-app skill: build, run and verify steps match the template contract', () => {
  const { body } = parseSkill('skills/surf-app/SKILL.md');
  for (const step of ['npm ci --ignore-scripts', 'npm run build', 'npm run dev', '127.0.0.1', '/api/market']) {
    assert.ok(body.includes(step), `surf-app must mention ${step}`);
  }
  assert.match(body, /NEXT_PUBLIC_/, 'surf-app must warn about public env vars');
  assert.doesNotMatch(body, /\bbun\b|\bpnpm\b|\byarn\b/, 'the template uses npm only');
  assert.doesNotMatch(body, /npx create-surf-app|npm (create|init) surf-app/, 'no unpublished npm entry');
});

test('surf-app skill: verification runs anonymously and stops on a key conflict', () => {
  // SDK contract: SURF_AUTH_MODE=anonymous and SURF_API_KEY must never both be set.
  for (const rel of ['skills/surf-app/SKILL.md', 'docs/agents.md']) {
    const text = readText(rel);
    assert.ok(text.includes('env -u SURF_API_KEY SURF_AUTH_MODE=anonymous npm run dev'), `${rel}: anonymous run command`);
    assert.match(text, /Never set\s+`SURF_AUTH_MODE=anonymous`\s+and\s+`SURF_API_KEY`|Do not set\s+`SURF_AUTH_MODE=anonymous`\s+together\s+with\s+`SURF_API_KEY`/, `${rel}: never both`);
    // A conflict means the user configured a key themselves. Switching to a keyed run
    // would spend their paid credits without asking.
    assert.doesNotMatch(text, /use plain `npm run dev`/i, `${rel}: must not fall back to a keyed run`);
    assert.match(text, /both\s+(are\s+)?set[\s\S]{0,400}\bstops?\b/i, `${rel}: stop on the conflict`);
  }
  const { body } = parseSkill('skills/surf-app/SKILL.md');
  assert.match(body, /do not (read|open)( or (read|open))?\s+`?\.env\.local`?/i);
  // Every dev-server start inside a bash block is the anonymous one.
  for (const block of shellBlocks(body)) {
    for (const line of block.split('\n')) {
      if (/npm run dev\b/.test(line)) assert.match(line, /env -u SURF_API_KEY SURF_AUTH_MODE=anonymous npm run dev/, line);
    }
  }
});

// The template table in the skill is what agents choose from: it must name every
// template the scaffolder offers, mark the default, and point the check in step 4
// at the route the app contract requires for that template.
test('surf-app skill: the template table matches the scaffolder and the app contract', () => {
  const { body } = parseSkill('skills/surf-app/SKILL.md');
  const rows = [...body.matchAll(/^\| `([a-z-]+)`( \(default\))? \|[^|\n]+\| `(\/api\/[^`]+)`[^|\n]* \|$/gm)];
  assert.deepEqual(rows.map((r) => r[1]), TEMPLATE_NAMES);
  assert.deepEqual(rows.filter((r) => r[2]).map((r) => r[1]), [DEFAULT_TEMPLATE]);
  for (const [, name, , checkPath] of rows) {
    assert.ok(TEMPLATE_ROUTES.get(name).some((route) => checkPath.startsWith(`/api/${route}`)), `${name}: ${checkPath}`);
  }
  const help = spawnSync(process.execPath, [path.join(ROOT, SCAFFOLDER), '--help'], { env: {}, encoding: 'utf8' }).stdout;
  for (const name of TEMPLATE_NAMES) assert.match(help, new RegExp(`^  ${name} `, 'm'), `--help lists ${name}`);
});

// portfolio needs the user's key: the anonymous check may only load the page and
// expect the route's own 401, with a fixed zero address, never printing a body.
test('surf-app portfolio check is anonymous, status-only and uses no real address', () => {
  const { body } = parseSkill('skills/surf-app/SKILL.md');
  const zero = `0x${'0'.repeat(40)}`;
  for (const block of shellBlocks(body)) {
    for (const line of block.split('\n').filter((l) => l.includes('/api/portfolio'))) {
      assert.ok(line.includes(`/api/portfolio?address=${zero}`), `portfolio call without the zero address: ${line}`);
      assert.match(line, /-o \/dev\/null -w '%\{http_code\}\\n'/, `portfolio call prints its body: ${line}`);
    }
  }
  const block = onlyBlock('skills/surf-app/SKILL.md', body, (b) => b.includes('/api/portfolio?address='), 'portfolio check');
  // Fake curl: answers like the anonymous app, printing a body unless -o is given.
  const curl = `out=""; url=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; -w) shift ;; http*) url="$1" ;; esac; shift; done
echo "curl $url" >> "$CALLS"
case "$url" in */api/portfolio*) code=401 ;; *) code=200 ;; esac
[ -z "$out" ] && printf '{"wallet":"leak"}'
echo "$code"
`;
  for (const shell of SHELLS) {
    const sb = makeSandbox({ curl });
    try {
      const result = runBlock(shell, block, { cwd: sb.work, env: sb.env({ APP_URL: 'http://127.0.0.1:3000' }) });
      assert.equal(result.status, 0, `${shell}: ${result.stderr}`);
      assert.equal(result.stdout, '200\n401\n', shell);
      assert.deepEqual(sb.calls(), ['curl http://127.0.0.1:3000/', `curl http://127.0.0.1:3000/api/portfolio?address=${zero}`], shell);
    } finally {
      sb.cleanup();
    }
  }
});

test('surf-app skill: dev server log and pid live in a mktemp folder that is cleaned up', () => {
  const { body } = parseSkill('skills/surf-app/SKILL.md');
  assert.match(body, /DEV_DIR=\$\(mktemp -d "\$\{TMPDIR:-\/tmp\}\/surf-app-dev\.XXXXXXXX"\)/);
  // Cleanup removes only its own files and the then-empty folder, never a whole tree.
  assert.doesNotMatch(body, /rm -rf "?\$\{?DEV_DIR/);
  assert.match(body, /rmdir "\$DEV_DIR"/);
  assert.doesNotMatch(body, /\/tmp\}?\/surf-app-dev\.log|\.surf-dev\.log/, 'no fixed log path');
  // The URL comes from this server's own log, never an assumed port that another app may own.
  assert.match(body, /APP_URL=\$\(grep -Eo 'http:\/\/127\\\.0\\\.0\\\.1:\[0-9\]\+' "\$\{DEV_DIR:\?\}\/dev\.log"/);
});

// Doc blocks run in a sandbox: PATH holds only fakes (each appends one line to calls.log)
// and links to a short list of system tools, HOME and TMPDIR point into the sandbox, and
// no other variables are passed. A command a block should not run is "not found", so a
// block can never reach the network, a real installer or the user's credentials.
const SYSTEM_TOOLS = ['basename', 'bash', 'cat', 'chmod', 'cp', 'cut', 'dirname', 'env', 'grep', 'head', 'mkdir', 'ps', 'rm', 'rmdir', 'seq', 'sh', 'sleep', 'tar', 'tr'];

function findSystemTool(name) {
  for (const dir of ['/usr/bin', '/bin']) {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

// Every shell a user may paste a block into that exists here; zsh is the macOS default.
const SHELLS = ['sh', 'bash', 'zsh'].filter(findSystemTool);

function makeSandbox(fakes = {}) {
  const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'surf-agents-box-')));
  const dir = {};
  for (const name of ['fake', 'sys', 'home', 'tmp', 'work']) {
    dir[name] = path.join(box, name);
    fs.mkdirSync(dir[name]);
  }
  for (const tool of SYSTEM_TOOLS) {
    const file = findSystemTool(tool);
    if (file) fs.symlinkSync(file, path.join(dir.sys, tool));
  }
  fs.symlinkSync(process.execPath, path.join(dir.sys, 'node'));
  // macOS mktemp ignores TMPDIR; this one creates the folder in the sandbox, so the
  // tests can see whether a block removed it.
  // A template argument is used as given; the blocks build it from $TMPDIR.
  const mktemp = `[ "$1" = -d ] || exit 64\n[ $# -eq 2 ] && exec ${findSystemTool('mktemp')} -d "$2"\nexec ${findSystemTool('mktemp')} -d "$TMPDIR/tmp.XXXXXXXX"\n`;
  for (const [name, body] of Object.entries({ mktemp, ...fakes })) {
    fs.writeFileSync(path.join(dir.fake, name), `#!/bin/sh\n${body}`, { mode: 0o755 });
  }
  const callsLog = path.join(box, 'calls.log');
  return {
    box,
    ...dir,
    env: (extra = {}) => ({ PATH: `${dir.fake}:${dir.sys}`, HOME: dir.home, TMPDIR: dir.tmp, CALLS: callsLog, ...extra }),
    calls: () => (fs.existsSync(callsLog) ? fs.readFileSync(callsLog, 'utf8').split('\n').filter(Boolean) : []),
    cleanup: () => fs.rmSync(box, { recursive: true, force: true }),
  };
}

function runBlock(shell, block, { cwd, env }) {
  // zsh -f: no startup files.
  const args = shell === 'zsh' ? ['-f', '-c', block] : ['-c', block];
  return spawnSync(findSystemTool(shell), args, { cwd, env, encoding: 'utf8', timeout: 30_000 });
}

function onlyBlock(rel, text, predicate, what) {
  const blocks = shellBlocks(text).filter(predicate);
  assert.equal(blocks.length, 1, `${rel}: expected exactly one ${what} block`);
  return blocks[0];
}

// Not a key format: the variable only has to be present for `env -u` to remove it.
const PLACEHOLDER_KEY = 'placeholder-for-tests';
const NPM_FAKE = 'echo "npm $* in=${PWD##*/} mode=${SURF_AUTH_MODE-} key=${SURF_API_KEY+set}" >> "$CALLS"\n';

// --- Surf CLI install blocks ---

const CLI_INSTALL_DOCS = ['README.md', 'docs/agents.md', 'skills/surf/SKILL.md'];

// The fake curl "downloads" this install.sh; it puts a new surf in ~/.local/bin.
const FAKE_INSTALL_SH = `echo "install.sh $*" >> "$CALLS"
[ "$FAIL" = install ] && exit 1
mkdir -p "$HOME/.local/bin"
printf '#!/bin/sh\\necho "new-surf $*" >> "$CALLS"\\n' > "$HOME/.local/bin/surf"
chmod 755 "$HOME/.local/bin/surf"
`;

const CLI_FAKES = {
  curl: 'echo "curl $*" >> "$CALLS"\n[ "$FAIL" = curl ] && exit 22\ncat "$INSTALL_SH" > install.sh\n',
  gh: 'echo "gh $*" >> "$CALLS"\n[ "$FAIL" = gh ] && exit 1\nexit 0\n',
  // An older surf already on PATH: the block must never run it.
  surf: 'echo "old-surf $*" >> "$CALLS"\n',
};

function runCliInstall(block, shell, fail) {
  const sb = makeSandbox(CLI_FAKES);
  try {
    const installSh = path.join(sb.box, 'install.sh.fixture');
    fs.writeFileSync(installSh, FAKE_INSTALL_SH);
    const result = runBlock(shell, block, { cwd: sb.work, env: sb.env({ INSTALL_SH: installSh, FAIL: fail }) });
    return { result, calls: sb.calls(), tmpLeft: fs.readdirSync(sb.tmp) };
  } finally {
    sb.cleanup();
  }
}

const CLI_FAILURES = [
  { fail: 'curl', ran: ['curl'] },
  { fail: 'gh', ran: ['curl', 'gh'] },
  { fail: 'install', ran: ['curl', 'gh', 'install.sh'] },
];

for (const rel of CLI_INSTALL_DOCS) {
  test(`${rel}: CLI install block stops non-zero at a failed step and never runs an old surf`, () => {
    const block = onlyBlock(rel, readText(rel), (b) => /\bsh install\.sh\b/.test(b), 'CLI install');
    for (const shell of SHELLS) {
      for (const { fail, ran } of CLI_FAILURES) {
        const { result, calls, tmpLeft } = runCliInstall(block, shell, fail);
        const where = `${rel} (${shell}, ${fail} fails)`;
        assert.notEqual(result.status, 0, `${where}: exit status must be non-zero`);
        assert.deepEqual(calls.map((c) => c.split(' ')[0]), ran, `${where}: calls ${JSON.stringify(calls)}`);
        assert.deepEqual(tmpLeft, [], `${where}: temporary folder left behind`);
      }
    }
  });

  test(`${rel}: CLI install block runs the new binary by its path after a verified install`, () => {
    const block = onlyBlock(rel, readText(rel), (b) => /\bsh install\.sh\b/.test(b), 'CLI install');
    for (const shell of SHELLS) {
      const { result, calls, tmpLeft } = runCliInstall(block, shell, '');
      const where = `${rel} (${shell})`;
      assert.equal(result.status, 0, `${where}: ${result.stderr}`);
      assert.deepEqual(calls.map((c) => c.split(' ')[0]), ['curl', 'gh', 'install.sh', 'new-surf', 'new-surf'], where);
      assert.match(calls[0], /releases\/download\/v1\.0\.12\/install\.sh/, where);
      assert.match(calls[1], /^gh attestation verify install\.sh /, where);
      assert.equal(calls[2], 'install.sh v1.0.12', where);
      assert.deepEqual(calls.slice(3), ['new-surf --version', 'new-surf telemetry disable'], where);
      assert.deepEqual(tmpLeft, [], `${where}: temporary folder left behind`);
    }
  });
}

// Interactive zsh treats `#` as a command unless interactivecomments is set, so blocks
// users paste into a terminal carry no comments, and a long URL sits on its own line.
test('CLI and Cursor install blocks paste into zsh: no comments, URL on its own line', () => {
  const blocks = [
    ...CLI_INSTALL_DOCS.map((rel) => [rel, onlyBlock(rel, readText(rel), (b) => /\bsh install\.sh\b/.test(b), 'CLI install')]),
    ['docs/agents.md', onlyBlock('docs/agents.md', readText('docs/agents.md'), (b) => b.includes('skills@1.10.1'), 'Cursor install')],
  ];
  for (const [rel, block] of blocks) {
    for (const line of block.split('\n')) assert.doesNotMatch(line, /(^|\s)#/, `${rel}: comment in a paste block: ${line}`);
  }
  for (const rel of CLI_INSTALL_DOCS) {
    const block = onlyBlock(rel, readText(rel), (b) => /\bsh install\.sh\b/.test(b), 'CLI install');
    assert.match(block, /^\s*"https:\/\/github\.com\/[^"\s]+\/install\.sh"$/m, `${rel}: URL on its own line`);
  }
});

// --- Create blocks: the scaffolder is the real one, npm is a fake ---

const hasScaffolder = fs.existsSync(path.join(ROOT, SCAFFOLDER));
const needsScaffolder = { skip: !hasScaffolder && `${SCAFFOLDER} is not in this checkout` };

function readmeCreateBlock() {
  return onlyBlock('README.md', readText('README.md'), (b) => b.includes(`${SCAFFOLDER} my-app`), 'create');
}

// README's block runs from the kit root; a link to the real bin/ stands in for it.
function runReadmeCreate(shell, prepare) {
  const sb = makeSandbox({ npm: NPM_FAKE });
  try {
    fs.symlinkSync(path.join(ROOT, 'bin'), path.join(sb.work, 'bin'));
    prepare?.(path.join(sb.work, 'my-app'));
    const result = runBlock(shell, readmeCreateBlock(), { cwd: sb.work, env: sb.env({ SURF_API_KEY: PLACEHOLDER_KEY }) });
    const appDir = path.join(sb.work, 'my-app');
    const files = fs.existsSync(appDir) ? fs.readdirSync(appDir).sort() : null;
    const kept = files?.includes('keep.txt') ? fs.readFileSync(path.join(appDir, 'keep.txt'), 'utf8') : null;
    return { result, calls: sb.calls(), files, kept };
  } finally {
    sb.cleanup();
  }
}

test('README create block: a non-empty folder stops the chain before npm runs', needsScaffolder, () => {
  for (const shell of SHELLS) {
    const { result, calls, files, kept } = runReadmeCreate(shell, (appDir) => {
      fs.mkdirSync(appDir);
      fs.writeFileSync(path.join(appDir, 'keep.txt'), 'user file\n');
    });
    assert.notEqual(result.status, 0, shell);
    assert.deepEqual(calls, [], `${shell}: npm must not run`);
    assert.deepEqual(files, ['keep.txt'], shell);
    assert.equal(kept, 'user file\n', shell);
  }
});

test('README create block: a new folder is scaffolded, then npm ci and an anonymous dev run in it', needsScaffolder, () => {
  for (const shell of SHELLS) {
    const { result, calls, files } = runReadmeCreate(shell);
    assert.equal(result.status, 0, `${shell}: ${result.stderr}`);
    assert.deepEqual(calls, [
      'npm ci --ignore-scripts in=my-app mode= key=set',
      'npm run dev in=my-app mode=anonymous key=',
    ], shell);
    assert.ok(files.includes('package.json'), shell);
  }
});

function surfAppCreateBlock() {
  const { body } = parseSkill('skills/surf-app/SKILL.md');
  return onlyBlock('skills/surf-app/SKILL.md', body, (b) => b.includes(`${SCAFFOLDER}" --template "\${TEMPLATE:?}" "\${APP_DIR:?}"`), 'create');
}

// Runs the skill's create block as a later shell would: APP_DIR and KIT come from the
// environment (or are missing), not from the block's own APP_DIR line.
function runSurfAppCreate(vars, prepare) {
  const sb = makeSandbox({ npm: NPM_FAKE });
  try {
    const appDir = path.join(sb.work, 'new-app');
    prepare?.(appDir);
    let script = surfAppCreateBlock().replace(/^APP_DIR=.*$/m, '');
    if (vars.template !== undefined) script = script.replace(/^TEMPLATE=.*$/m, `TEMPLATE=${vars.template}`);
    const env = sb.env({ ...(vars.kit && { KIT: ROOT }), ...(vars.appDir && { APP_DIR: appDir }) });
    const result = runBlock('bash', script, { cwd: sb.work, env });
    const files = fs.existsSync(appDir) ? fs.readdirSync(appDir).sort() : null;
    return { result, calls: sb.calls(), files, workFiles: fs.readdirSync(sb.work) };
  } finally {
    sb.cleanup();
  }
}

test('surf-app create block: a non-empty target stops before npm runs', needsScaffolder, () => {
  const { result, calls, files } = runSurfAppCreate({ kit: true, appDir: true }, (appDir) => {
    fs.mkdirSync(appDir);
    fs.writeFileSync(path.join(appDir, 'keep.txt'), 'user file\n');
  });
  assert.notEqual(result.status, 0, 'the block must fail on a non-empty folder');
  assert.deepEqual(calls, [], 'npm must not run in an existing folder');
  assert.deepEqual(files, ['keep.txt']);
});

test('surf-app create block: an unset KIT or APP_DIR fails before anything runs', needsScaffolder, () => {
  for (const vars of [{ appDir: true }, { kit: true }]) {
    const { result, calls, workFiles } = runSurfAppCreate(vars);
    assert.notEqual(result.status, 0, JSON.stringify(vars));
    assert.match(result.stderr, vars.kit ? /APP_DIR/ : /KIT/);
    assert.deepEqual(calls, [], 'npm must not run');
    assert.deepEqual(workFiles, [], 'nothing may be created');
  }
});

test('surf-app create block: an unknown template fails before anything is created', needsScaffolder, () => {
  for (const template of ['constructor', '_shared', '../market', 'nope']) {
    const { result, calls, workFiles } = runSurfAppCreate({ kit: true, appDir: true, template });
    assert.notEqual(result.status, 0, template);
    assert.match(result.stderr, /unknown template/, template);
    assert.deepEqual(calls, [], `${template}: npm must not run`);
    assert.deepEqual(workFiles, [], `${template}: nothing may be created`);
  }
});

test('surf-app create block: a new folder is scaffolded, then npm ci and build run in it', needsScaffolder, () => {
  const { result, calls, files } = runSurfAppCreate({ kit: true, appDir: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(calls, ['npm ci --ignore-scripts in=new-app mode= key=', 'npm run build in=new-app mode= key=']);
  assert.ok(files.includes('package.json'));
});

// --- surf-app dev server: start and stop in separate shells ---

// Like npm → next dev, the process holding the port is a grandchild of npm.
const DEV_NPM_FAKE = `${NPM_FAKE}[ "$1 $2" = "run dev" ] || exit 0
sh -c 'node "$LISTENER"; :'
`;
const LISTENER = `const fs = require('node:fs');
const server = require('node:net').createServer().listen(0, '127.0.0.1', () => {
  fs.writeFileSync(process.env.LISTENER_PID, String(process.pid));
  console.log('- Local: http://127.0.0.1:' + server.address().port);
});
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(read, what) {
  for (let i = 0; i < 100; i += 1) {
    const value = read();
    if (value) return value;
    await sleep(100);
  }
  assert.fail(`timed out waiting for ${what}`);
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function runDevStartStop(shell, startBlock, stopBlock) {
  const sb = makeSandbox({ npm: DEV_NPM_FAKE });
  let listenerPid;
  try {
    const appDir = path.join(sb.work, 'app');
    fs.mkdirSync(appDir);
    fs.writeFileSync(path.join(sb.box, 'listener.cjs'), LISTENER);
    const pidFile = path.join(sb.box, 'listener.pid');
    const startEnv = sb.env({ APP_DIR: appDir, SURF_API_KEY: PLACEHOLDER_KEY, LISTENER: path.join(sb.box, 'listener.cjs'), LISTENER_PID: pidFile });
    const start = runBlock(shell, startBlock, { cwd: sb.work, env: startEnv });
    assert.equal(start.status, 0, `${shell}: ${start.stderr}`);
    const devDir = /DEV_DIR=(\S+)/.exec(start.stdout)?.[1];
    assert.ok(devDir?.startsWith(sb.tmp), `DEV_DIR must be a new folder under TMPDIR: ${start.stdout}`);
    listenerPid = Number(await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8'), 'the dev server'));
    assert.deepEqual(sb.calls(), ['npm run dev in=app mode=anonymous key=']);

    const unset = runBlock(shell, stopBlock, { cwd: sb.work, env: sb.env() });
    assert.notEqual(unset.status, 0, shell);
    assert.match(unset.stderr, /DEV_DIR/, shell);
    assert.ok(isRunning(listenerPid), `${shell}: an unset DEV_DIR must not stop anything`);

    const stop = runBlock(shell, stopBlock, { cwd: sb.work, env: sb.env({ DEV_DIR: devDir }) });
    assert.equal(stop.status, 0, `${shell}: ${stop.stderr}`);
    assert.match(stop.stdout, /dev server stopped/, shell);
    assert.equal(fs.existsSync(devDir), false, `${shell}: DEV_DIR must be removed`);
    await waitFor(() => !isRunning(listenerPid), 'the listener to exit');
  } finally {
    if (listenerPid && isRunning(listenerPid)) process.kill(listenerPid, 'SIGKILL');
    sb.cleanup();
  }
}

test('surf-app dev blocks: stop ends the whole server, frees its port and refuses an unset DEV_DIR', async () => {
  const { body } = parseSkill('skills/surf-app/SKILL.md');
  const rel = 'skills/surf-app/SKILL.md';
  const startBlock = onlyBlock(rel, body, (b) => /npm run dev >/.test(b), 'dev start');
  const stopBlock = onlyBlock(rel, body, (b) => b.includes('port_in_use()'), 'dev stop');
  for (const shell of SHELLS) await runDevStartStop(shell, startBlock, stopBlock);
});

// Hand-made folders for the stop block's refusal checks. No server runs here.
function makeDevDir(parent, name, { marker = 'surf-app dev server', pid } = {}) {
  const dir = path.join(parent, name);
  fs.mkdirSync(dir);
  if (marker !== null) fs.writeFileSync(path.join(dir, 'surf-app-dev'), `${marker}\n`);
  if (pid !== undefined) fs.writeFileSync(path.join(dir, 'pid'), `${pid}\n`);
  fs.writeFileSync(path.join(dir, 'dev.log'), '');
  return dir;
}

function snapshot(dir) {
  return fs.readdirSync(dir).sort().map((name) => {
    const file = path.join(dir, name);
    const stat = fs.lstatSync(file);
    return stat.isSymbolicLink() ? `${name} -> ${fs.readlinkSync(file)}` : `${name}: ${fs.readFileSync(file, 'utf8')}`;
  });
}

test('surf-app stop block: refuses folders and processes it did not create and touches nothing there', async () => {
  const { body } = parseSkill('skills/surf-app/SKILL.md');
  const stopBlock = onlyBlock('skills/surf-app/SKILL.md', body, (b) => b.includes('port_in_use()'), 'dev stop');
  const sb = makeSandbox();
  // A live process that is not a group leader started by npm.
  const other = spawn(findSystemTool('sleep'), ['30'], { stdio: 'ignore' });
  const deadPid = spawnSync(findSystemTool('sh'), ['-c', 'exit 0']).pid;
  try {
    const target = makeDevDir(sb.work, 'surf-app-dev.target', { pid: deadPid });
    const pidSource = path.join(sb.work, 'pid-source');
    fs.writeFileSync(pidSource, `${deadPid}\n`);
    const cases = {
      'unrelated folder name': makeDevDir(sb.work, 'precious', { pid: deadPid }),
      'no marker': makeDevDir(sb.work, 'surf-app-dev.nomarker', { marker: null, pid: deadPid }),
      'wrong marker': makeDevDir(sb.work, 'surf-app-dev.badmarker', { marker: 'something else', pid: deadPid }),
      'no pid file': makeDevDir(sb.work, 'surf-app-dev.nopid'),
      'pid not a number': makeDevDir(sb.work, 'surf-app-dev.badpid', { pid: 'abc' }),
      'pid 1': makeDevDir(sb.work, 'surf-app-dev.pid1', { pid: 1 }),
      'someone else\'s process': makeDevDir(sb.work, 'surf-app-dev.other', { pid: other.pid }),
      'pid file is a symlink': makeDevDir(sb.work, 'surf-app-dev.pidlink'),
      'folder is a symlink': path.join(sb.work, 'surf-app-dev.link'),
    };
    fs.symlinkSync(pidSource, path.join(cases['pid file is a symlink'], 'pid'));
    fs.symlinkSync(target, cases['folder is a symlink']);
    const before = Object.fromEntries(fs.readdirSync(sb.work).map((n) => [n, fs.lstatSync(path.join(sb.work, n)).isDirectory() ? snapshot(path.join(sb.work, n)) : null]));
    for (const shell of SHELLS) {
      for (const [what, devDir] of Object.entries(cases)) {
        const result = runBlock(shell, stopBlock, { cwd: sb.work, env: sb.env({ DEV_DIR: devDir }) });
        assert.notEqual(result.status, 0, `${shell}, ${what}: must refuse`);
        assert.match(result.stderr, /refusing to clean up/, `${shell}, ${what}: ${result.stderr}`);
      }
    }
    const after = Object.fromEntries(fs.readdirSync(sb.work).map((n) => [n, fs.lstatSync(path.join(sb.work, n)).isDirectory() ? snapshot(path.join(sb.work, n)) : null]));
    assert.deepEqual(after, before, 'a refused run must not change any folder');
    assert.ok(isRunning(other.pid), 'a refused run must not signal the process');

    // A valid folder with a file the block did not create: its own files go, the rest stays.
    for (const shell of SHELLS) {
      const extra = makeDevDir(sb.work, `surf-app-dev.extra-${shell}`, { pid: deadPid });
      fs.writeFileSync(path.join(extra, 'keep.txt'), 'user file\n');
      const result = runBlock(shell, stopBlock, { cwd: sb.work, env: sb.env({ DEV_DIR: extra }) });
      assert.notEqual(result.status, 0, `${shell}: rmdir of a non-empty folder must fail the block`);
      assert.deepEqual(snapshot(extra), ['keep.txt: user file\n'], shell);
    }
  } finally {
    other.kill('SIGKILL');
    sb.cleanup();
  }
});

// --- Cursor: the skills installer block ---

const SKILLS_FAKE = 'echo "skills $* telemetry=${DISABLE_TELEMETRY-}" >> "$CALLS"\n[ "$FAIL" = skills ] && exit 1\nexit 0\n';
const CURSOR_FAKES = {
  git: `echo "git $*" >> "$CALLS"
[ "$FAIL" = git ] && exit 128
case "$*" in
  *"rev-parse HEAD") echo "$GIT_HEAD" ;;
  *"rev-parse v0.1.0^{commit}") echo "$GIT_TAG" ;;
  *"status --porcelain") printf '%s' "$GIT_STATUS" ;;
  *) exit 1 ;;
esac
`,
  npm: `echo "npm $*" >> "$CALLS"
case "$1" in
  init) echo '{}' > package.json ;;
  install)
    [ "$FAIL" = install ] && exit 1
    mkdir -p node_modules/.bin
    printf '#!/bin/sh\\n%s' "$SKILLS_FAKE" > node_modules/.bin/skills
    chmod 755 node_modules/.bin/skills ;;
  audit) [ "$FAIL" = audit ] && exit 1 ;;
esac
exit 0
`,
};

function runCursorInstall(block, shell, { fail = '', head = 'abc123', tag = 'abc123' } = {}) {
  const sb = makeSandbox(CURSOR_FAKES);
  try {
    fs.mkdirSync(path.join(sb.work, 'surf-devkit'));
    const env = sb.env({ FAIL: fail, GIT_HEAD: head, GIT_TAG: tag, SKILLS_FAKE });
    const result = runBlock(shell, block, { cwd: sb.work, env });
    return { result, calls: sb.calls(), tmpLeft: fs.readdirSync(sb.tmp), kit: path.join(sb.work, 'surf-devkit') };
  } finally {
    sb.cleanup();
  }
}

test('docs/agents.md: Cursor block stops non-zero at a failed step and installs from the verified clone', () => {
  const block = onlyBlock('docs/agents.md', readText('docs/agents.md'), (b) => b.includes('skills@1.10.1'), 'Cursor install');
  const steps = ['git -C', 'git -C', 'npm init', 'npm install', 'npm audit', 'skills add'];
  const scenarios = [
    { what: 'clone is not the release commit', opts: { tag: 'other' }, ran: 2 },
    { what: 'npm install fails', opts: { fail: 'install' }, ran: 4 },
    { what: 'signature check fails', opts: { fail: 'audit' }, ran: 5 },
    { what: 'skills add fails', opts: { fail: 'skills' }, ran: 6 },
  ];
  for (const shell of SHELLS) {
    for (const { what, opts, ran } of scenarios) {
      const { result, calls, tmpLeft } = runCursorInstall(block, shell, opts);
      const where = `${shell}, ${what}`;
      assert.notEqual(result.status, 0, `${where}: exit status must be non-zero`);
      assert.deepEqual(calls.map((c) => c.split(' ').slice(0, 2).join(' ')), steps.slice(0, ran), `${where}: ${JSON.stringify(calls)}`);
      assert.deepEqual(tmpLeft, [], `${where}: temporary folder left behind`);
    }
    const { result, calls, tmpLeft, kit } = runCursorInstall(block, shell);
    assert.equal(result.status, 0, `${shell}: ${result.stderr}`);
    assert.deepEqual(calls.map((c) => c.split(' ').slice(0, 2).join(' ')), steps, shell);
    assert.equal(calls.at(-1), `skills add ${kit} -g -a cursor -y telemetry=1`, shell);
    assert.deepEqual(tmpLeft, [], `${shell}: temporary folder left behind`);
  }
});

// Not a clone (e.g. an unpacked ZIP): both rev-parse calls fail or print nothing.
// Two empty results must not compare equal and let the install run.
test('docs/agents.md: Cursor block stops before installing when the clone commits cannot be read', () => {
  const block = onlyBlock('docs/agents.md', readText('docs/agents.md'), (b) => b.includes('skills@1.10.1'), 'Cursor install');
  const scenarios = [
    { what: 'both rev-parse calls fail', opts: { fail: 'git' } },
    { what: 'both rev-parse calls print nothing', opts: { head: '', tag: '' } },
  ];
  for (const shell of SHELLS) {
    for (const { what, opts } of scenarios) {
      const { result, calls, tmpLeft } = runCursorInstall(block, shell, opts);
      const where = `${shell}, ${what}`;
      assert.notEqual(result.status, 0, `${where}: exit status must be non-zero`);
      assert.ok(calls.length > 0 && calls.every((c) => c.startsWith('git ')), `${where}: only git may run: ${JSON.stringify(calls)}`);
      assert.deepEqual(tmpLeft, [], `${where}: temporary folder left behind`);
    }
  }
});

// --- DeepSeek Harness: the manual copy and remove blocks ---

const DSH_INSTALL = () => onlyBlock('docs/agents.md', readText('docs/agents.md'), (b) => b.includes('git -C "$KIT_DIR" archive') && b.includes('DSH_HOME'), 'DeepSeek Harness install');
const DSH_REMOVE = () => onlyBlock('docs/agents.md', readText('docs/agents.md'), (b) => b.includes('rm -rf "$DEST/surf"'), 'DeepSeek Harness remove');
// The release the install block copies, as it names it.
const DSH_TAG = () => /rev-parse '(v\d+\.\d+\.\d+)\^\{commit\}'/.exec(DSH_INSTALL())[1];
// Every entry under dir: a file with its content, a link as its target (not followed).
function treeOf(dir) {
  const out = {};
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isSymbolicLink()) out[rel + e.name] = `link to ${fs.readlinkSync(full)}`;
      else if (e.isDirectory()) { out[`${rel}${e.name}/`] = 'folder'; walk(full, `${rel}${e.name}/`); }
      else out[rel + e.name] = fs.readFileSync(full, 'utf8');
    }
  };
  walk(dir, '');
  return out;
}
const RELEASED = { 'surf/': 'folder', 'surf/SKILL.md': 'kit surf\n', 'surf-app/': 'folder', 'surf-app/SKILL.md': 'kit surf-app\n' };
// Whether the file system holding dir ignores case in names (APFS by default, most Linux file systems not).
function ignoresCase(dir) {
  const probe = path.join(dir, 'Case-Probe');
  fs.writeFileSync(probe, '');
  try { return fs.existsSync(path.join(dir, 'case-probe')); } finally { fs.rmSync(probe); }
}
// A sandbox with a clone of the kit at the release tag, a release folder and Cursor's copy in
// ~/.agents/skills. With realGit the clone is a real repository and git is the system's; otherwise
// git is the fake that answers rev-parse and status from the environment and fails anything else.
function dshSandbox({ realGit = false } = {}) {
  const sb = makeSandbox(realGit ? {} : CURSOR_FAKES);
  const kit = path.join(sb.work, 'surf-devkit');
  for (const skill of ['surf', 'surf-app']) {
    fs.mkdirSync(path.join(kit, 'skills', skill), { recursive: true });
    fs.writeFileSync(path.join(kit, 'skills', skill, 'SKILL.md'), `kit ${skill}\n`);
    fs.mkdirSync(path.join(sb.home, '.agents/skills', skill), { recursive: true });
    fs.writeFileSync(path.join(sb.home, '.agents/skills', skill, 'SKILL.md'), `cursor ${skill}\n`);
  }
  fs.mkdirSync(path.join(sb.home, '.surf-devkit/v0.1.0/skills/surf'), { recursive: true });
  fs.writeFileSync(path.join(sb.home, '.surf-devkit/v0.1.0/skills/surf/SKILL.md'), 'release surf\n');
  if (realGit) {
    const git = (...args) => execFileSync(findSystemTool('git'), ['-C', kit, '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {
      env: { PATH: process.env.PATH, HOME: sb.home, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    fs.writeFileSync(path.join(kit, '.gitignore'), '*.local\n');
    git('init', '-q');
    git('add', '-A');
    git('commit', '-q', '-m', 'release');
    git('tag', DSH_TAG());
    sb.git = git;
    fs.symlinkSync(findSystemTool('git'), path.join(sb.sys, 'git'));
  }
  return sb;
}
function runDsh(block, shell, sb, { fail = '', head = 'abc123', tag = 'abc123', status = '', env = {} } = {}) {
  return runBlock(shell, block, { cwd: sb.work, env: sb.env({ FAIL: fail, GIT_HEAD: head, GIT_TAG: tag, GIT_STATUS: status, ...env }) });
}

test('docs/agents.md: DeepSeek Harness block copies both skills from the release tag of a clean clone', () => {
  for (const shell of SHELLS) {
    for (const dshHome of [undefined, 'custom-dsh']) {
      const sb = dshSandbox({ realGit: true });
      try {
        const env = dshHome ? { DSH_HOME: path.join(sb.home, dshHome) } : {};
        const result = runDsh(DSH_INSTALL(), shell, sb, { env });
        const where = `${shell}, DSH_HOME=${dshHome}`;
        assert.equal(result.status, 0, `${where}: ${result.stderr}`);
        assert.deepEqual(treeOf(path.join(dshHome ? env.DSH_HOME : path.join(sb.home, '.dsh'), 'skills')), RELEASED, where);
        assert.deepEqual(fs.readdirSync(sb.tmp), [], `${where}: temporary folder left behind`);
      } finally {
        sb.cleanup();
      }
    }
  }
});

// The working tree may hold what git status does not show: an ignored file, or an edit to a
// file marked assume-unchanged. Neither may reach the copy.
test('docs/agents.md: DeepSeek Harness block copies the tag, not ignored files or hidden edits in the clone', () => {
  for (const shell of SHELLS) {
    const sb = dshSandbox({ realGit: true });
    try {
      const kit = path.join(sb.work, 'surf-devkit');
      fs.writeFileSync(path.join(kit, 'skills/surf/notes.local'), 'ignored\n');
      sb.git('update-index', '--assume-unchanged', 'skills/surf-app/SKILL.md');
      fs.writeFileSync(path.join(kit, 'skills/surf-app/SKILL.md'), 'edited\n');
      assert.equal(sb.git('status', '--porcelain').toString(), '', 'git status shows neither');
      const result = runDsh(DSH_INSTALL(), shell, sb);
      assert.equal(result.status, 0, `${shell}: ${result.stderr}`);
      assert.deepEqual(treeOf(path.join(sb.home, '.dsh/skills')), RELEASED, shell);
    } finally {
      sb.cleanup();
    }
  }
});

// Not a clone, not at the tag, or changed since: nothing is copied. Two empty
// rev-parse results must not compare equal and let the copy run.
test('docs/agents.md: DeepSeek Harness block copies nothing unless the clone is exactly the release', () => {
  const scenarios = [
    { what: 'every git call fails', opts: { fail: 'git' } },
    { what: 'both rev-parse calls print nothing', opts: { head: '', tag: '' } },
    { what: 'the clone is at another commit', opts: { tag: 'other' } },
    { what: 'a file in the clone is changed', opts: { status: ' M skills/surf/SKILL.md\n' } },
  ];
  for (const shell of SHELLS) {
    for (const { what, opts } of scenarios) {
      const sb = dshSandbox();
      try {
        const before = treeOf(sb.home);
        const result = runDsh(DSH_INSTALL(), shell, sb, opts);
        const where = `${shell}, ${what}`;
        assert.notEqual(result.status, 0, `${where}: exit status must be non-zero`);
        assert.deepEqual(treeOf(sb.home), before, `${where}: nothing may change`);
        assert.ok(!sb.calls().some((c) => / archive /.test(c)), `${where}: nothing may be copied`);
      } finally {
        sb.cleanup();
      }
    }
  }
});

// Where $DSH_HOME/skills may not lead: Cursor's ~/.agents/skills, the release folders, or
// $DSH_AGENTS_HOME/skills; equal to one, inside one, or holding one.
const DSH_WRONG_PLACE = [
  ['DSH_HOME is ~/.agents', (sb) => ({ DSH_HOME: path.join(sb.home, '.agents') })],
  ['~/.dsh/skills is a link to ~/.agents/skills', (sb) => {
    fs.mkdirSync(path.join(sb.home, '.dsh'));
    fs.symlinkSync(path.join(sb.home, '.agents/skills'), path.join(sb.home, '.dsh/skills'));
    return {};
  }],
  ['~/.dsh/skills is a link to ~/.agents, which holds ~/.agents/skills', (sb) => {
    fs.mkdirSync(path.join(sb.home, '.dsh'));
    fs.symlinkSync(path.join(sb.home, '.agents'), path.join(sb.home, '.dsh/skills'));
    return {};
  }],
  ['DSH_HOME is a release folder', (sb) => ({ DSH_HOME: path.join(sb.home, '.surf-devkit/v0.1.0') })],
  ['DSH_HOME is a folder not yet made inside ~/.surf-devkit', (sb) => ({ DSH_HOME: path.join(sb.home, '.surf-devkit/dsh/home') })],
  ['DSH_HOME is a link into ~/.surf-devkit', (sb) => {
    fs.symlinkSync(path.join(sb.home, '.surf-devkit'), path.join(sb.home, 'dsh-link'));
    return { DSH_HOME: path.join(sb.home, 'dsh-link/x') };
  }],
  ['~/.dsh/skills is a link to nothing', (sb) => {
    fs.mkdirSync(path.join(sb.home, '.dsh'));
    fs.symlinkSync(path.join(sb.home, '.agents/missing'), path.join(sb.home, '.dsh/skills'));
    return {};
  }],
  ['DSH_HOME is DSH_AGENTS_HOME', (sb) => {
    fs.mkdirSync(path.join(sb.home, 'shared/skills/surf'), { recursive: true });
    fs.writeFileSync(path.join(sb.home, 'shared/skills/surf/SKILL.md'), 'shared surf\n');
    return { DSH_HOME: path.join(sb.home, 'shared'), DSH_AGENTS_HOME: path.join(sb.home, 'shared') };
  }],
];

test('docs/agents.md: DeepSeek Harness install and remove blocks stop when $DSH_HOME/skills is, is inside or holds a protected folder', () => {
  for (const [kind, block] of [['install', DSH_INSTALL()], ['remove', DSH_REMOVE()]]) {
    for (const shell of SHELLS) {
      for (const [what, arrange] of DSH_WRONG_PLACE) {
        const sb = dshSandbox();
        try {
          const env = arrange(sb);
          const before = treeOf(sb.home);
          const result = runDsh(block, shell, sb, { env });
          const where = `${kind}, ${shell}, ${what}`;
          assert.notEqual(result.status, 0, `${where}: exit status must be non-zero`);
          assert.match(result.stderr, /left it alone/, `${where}: ${result.stderr}`);
          assert.deepEqual(treeOf(sb.home), before, `${where}: nothing may change`);
        } finally {
          sb.cleanup();
        }
      }
    }
  }
});

test('docs/agents.md: DeepSeek Harness install rejects an empty shared DSH_AGENTS_HOME/skills', () => {
  for (const shell of SHELLS) {
    const sb = dshSandbox();
    try {
      const shared = path.join(sb.home, 'shared');
      const skills = path.join(shared, 'skills');
      fs.mkdirSync(skills, { recursive: true });
      const result = runDsh(DSH_INSTALL(), shell, sb, { env: { DSH_HOME: shared, DSH_AGENTS_HOME: shared } });
      assert.equal(result.status, 1, shell);
      assert.ok(result.stderr.includes(`${skills} is ${skills}, is inside it or holds it; left it alone`), `${shell}: ${result.stderr}`);
      assert.deepEqual(fs.readdirSync(skills), [], shell);
      assert.ok(!sb.calls().some((c) => / archive /.test(c)), shell);
    } finally {
      sb.cleanup();
    }
  }
});

const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;
function withoutAccess(dir, run) {
  fs.chmodSync(dir, 0);
  try { return run(); } finally { fs.chmodSync(dir, 0o755); }
}

for (const [kind, block] of [['install', DSH_INSTALL()], ['remove', DSH_REMOVE()]]) {
  test(`docs/agents.md: DeepSeek Harness ${kind} stops when a protected skills path is inaccessible`, { skip: asRoot && 'root ignores folder permissions' }, () => {
    for (const shell of SHELLS) {
      for (const name of ['.agents', 'custom-agents']) {
        const sb = dshSandbox();
        const parent = path.join(sb.home, name);
        const other = path.join(parent, 'skills');
        const shared = path.join(sb.home, 'shared');
        const env = name === '.agents' ? {} : { DSH_AGENTS_HOME: parent };
        try {
          fs.renameSync(path.join(sb.home, '.agents/skills'), kind === 'remove' ? shared : path.join(sb.home, 'cursor'));
          fs.mkdirSync(shared, { recursive: true });
          fs.mkdirSync(parent, { recursive: true });
          fs.symlinkSync(shared, other);
          fs.mkdirSync(path.join(sb.home, '.dsh'));
          fs.symlinkSync(shared, path.join(sb.home, '.dsh/skills'));
          const before = treeOf(sb.home);
          const result = withoutAccess(parent, () => runDsh(block, shell, sb, { env }));
          assert.equal(result.status, 1, shell);
          assert.ok(result.stderr.includes(`Cannot check ${other} (EACCES)`), `${shell}: ${result.stderr}`);
          assert.deepEqual(treeOf(sb.home), before, shell);
        } finally {
          sb.cleanup();
        }
      }
    }
  });

  // Keep a regression from spinning on dirname "." even if both path checks are removed.
  const bounded = `dirname() {
    case "$1" in /*) command dirname "$1" ;; *) echo "invalid dirname" >> "$CALLS"; echo / ;; esac
  }
  ${block}`;
  test(`docs/agents.md: DeepSeek Harness ${kind} stops when it cannot enter a protected folder`, { skip: asRoot && 'root ignores folder permissions' }, () => {
    for (const shell of SHELLS) {
      const sb = dshSandbox();
      const other = path.join(sb.home, '.agents/skills');
      try {
        fs.mkdirSync(path.join(sb.home, '.dsh/skills'), { recursive: true });
        const before = treeOf(sb.home);
        const result = withoutAccess(other, () => runDsh(bounded, shell, sb));
        assert.equal(result.status, 1, shell);
        assert.ok(result.stderr.includes(`Cannot enter ${other}`), `${shell}: ${result.stderr}`);
        assert.ok(!sb.calls().includes('invalid dirname'), shell);
        assert.deepEqual(treeOf(sb.home), before, shell);
      } finally {
        sb.cleanup();
      }
    }
  });

  test(`docs/agents.md: DeepSeek Harness ${kind} rejects empty and relative physical paths`, () => {
    for (const shell of SHELLS) {
      const sb = dshSandbox();
      try {
        fs.mkdirSync(path.join(sb.home, '.dsh/skills'), { recursive: true });
        for (const bad of ['', 'relative']) {
          const result = runDsh(`pwd() { echo "$BAD"; }\n${bounded}`, shell, sb, { env: { BAD: bad } });
          assert.equal(result.status, 1, shell);
          assert.match(result.stderr, /left it alone/, shell);
          assert.ok(!sb.calls().includes('invalid dirname'), shell);
        }
      } finally {
        sb.cleanup();
      }
    }
  });
}

// $HOME/.Agents names ~/.agents on a file system that ignores case (macOS by default) and a
// folder of its own where case matters. Each block must do the right thing for the file
// system the test runs on.
test('docs/agents.md: DeepSeek Harness install and remove blocks handle a DSH_HOME that differs from ~/.agents only in case', () => {
  for (const shell of SHELLS) {
    for (const [kind, block] of [['install', DSH_INSTALL()], ['remove', DSH_REMOVE()]]) {
      const sb = dshSandbox({ realGit: true });
      try {
        const alias = path.join(sb.home, '.Agents');
        const agents = treeOf(path.join(sb.home, '.agents'));
        const result = runDsh(block, shell, sb, { env: { DSH_HOME: alias } });
        const where = `${kind}, ${shell}`;
        if (ignoresCase(sb.home)) {
          assert.notEqual(result.status, 0, `${where}: must stop, .Agents is ~/.agents here`);
          assert.match(result.stderr, /is inside it or holds it; left it alone/, `${where}: ${result.stderr}`);
        } else {
          assert.equal(result.status, 0, `${where}: .Agents is a folder of its own here: ${result.stderr}`);
          if (kind === 'install') assert.deepEqual(treeOf(path.join(alias, 'skills')), RELEASED, where);
        }
        assert.deepEqual(treeOf(path.join(sb.home, '.agents')), agents, `${where}: Cursor's copy must not change`);
      } finally {
        sb.cleanup();
      }
    }
  }
});

test('docs/agents.md: DeepSeek Harness remove block removes only the two skills, also through a DSH_HOME link to a folder of its own', () => {
  for (const shell of SHELLS) {
    const sb = dshSandbox();
    try {
      const own = path.join(sb.box, 'elsewhere');
      for (const name of ['surf', 'surf-app', 'other']) {
        fs.mkdirSync(path.join(own, 'skills', name), { recursive: true });
        fs.writeFileSync(path.join(own, 'skills', name, 'SKILL.md'), `${name}\n`);
      }
      fs.symlinkSync(own, path.join(sb.home, 'dsh-link'));
      const agents = treeOf(path.join(sb.home, '.agents'));
      const result = runDsh(DSH_REMOVE(), shell, sb, { env: { DSH_HOME: path.join(sb.home, 'dsh-link') } });
      assert.equal(result.status, 0, `${shell}: ${result.stderr}`);
      assert.deepEqual(treeOf(path.join(own, 'skills')), { 'other/': 'folder', 'other/SKILL.md': 'other\n' }, shell);
      assert.deepEqual(treeOf(path.join(sb.home, '.agents')), agents, shell);
    } finally {
      sb.cleanup();
    }
  }
});

test('install steps verify signatures before running anything', () => {
  for (const rel of ['skills/surf-app/SKILL.md', 'docs/agents.md']) {
    const clones = shellBlocks(readText(rel)).filter((b) => /\bclone\b[\s\S]*github\.com\/asksurf-ai\/surf-devkit/.test(b));
    assert.ok(clones.length > 0, `${rel}: expected a kit clone block`);
  }
  for (const rel of [...DIST_DOCS, 'README.md']) {
    const text = readText(rel);
    assert.doesNotMatch(text, /\|\s*(sudo\s+)?(ba|z)?sh\b/, `${rel}: never pipe a download into a shell`);
    assert.doesNotMatch(text, /npx\s+(-y\s+)?skills\b/, `${rel}: run the skills installer only after verifying it`);
    for (const block of shellBlocks(text)) {
      if (/\bsh install\.sh/.test(block)) {
        // The release attestation check must come first; the block runs under set -e
        // (the tests above run it with each step failing).
        assert.match(block, /set -eu[\s\S]*gh attestation verify install\.sh[\s\S]*\bsh install\.sh/, `${rel}: install.sh unverified`);
      }
      const clonesKit = /\bclone\b[\s\S]*github\.com\/asksurf-ai\/surf-devkit/.test(block);
      if (clonesKit || /marketplace add asksurf-ai\/surf-devkit|skills"? add asksurf-ai\/surf-devkit/.test(block)) {
        assert.match(block, /gh release verify/, `${rel}: kit release not verified in:\n${block}`);
      }
      if (/\bskills"? (add|remove)\b/.test(block)) {
        assert.match(block, /skills@1\.10\.1/, `${rel}: pin skills@1.10.1`);
        assert.match(block, /npm audit signatures/, `${rel}: verify the skills package`);
        assert.match(block, /--ignore-scripts/, `${rel}: no install scripts`);
        for (const line of block.split('\n')) {
          if (/\bskills"? (add|remove)\b/.test(line)) assert.match(line, /DISABLE_TELEMETRY=1/, `${rel}: telemetry off: ${line}`);
        }
      }
      if (clonesKit) {
        assert.match(block, /rev-parse "\$VERSION"/, `${rel}: compare the clone with the verified tag`);
      }
    }
  }
});

test('Claude Code marketplace installs the repo root as plugin surf-devkit', () => {
  const marketplace = readJson('.claude-plugin/marketplace.json');
  assert.equal(marketplace.name, PLUGIN_NAME);
  assert.ok(marketplace.owner?.name, 'marketplace owner.name is required');
  assert.equal(marketplace.plugins.length, 1);
  const [entry] = marketplace.plugins;
  assert.equal(entry.name, PLUGIN_NAME);
  // The plugin root must be the repo root so the installed copy carries bin/,
  // templates/ and packages/ next to skills/.
  assert.equal(path.resolve(ROOT, entry.source), ROOT);
  assert.equal(entry.version ?? pluginVersion, pluginVersion);
});

test('Claude Code plugin manifest', () => {
  const plugin = readJson('.claude-plugin/plugin.json');
  assert.equal(plugin.name, PLUGIN_NAME);
  assert.match(plugin.version, /^\d+\.\d+\.\d+$/);
  assert.equal(plugin.license, 'MIT');
  assert.equal(plugin.hooks, undefined, 'the kit installs no hooks');
  assert.equal(plugin.mcpServers, undefined);
});

test('Codex marketplace and plugin manifest agree with Claude Code', () => {
  const marketplace = readJson('.agents/plugins/marketplace.json');
  assert.equal(marketplace.name, PLUGIN_NAME);
  assert.equal(marketplace.plugins.length, 1);
  const [entry] = marketplace.plugins;
  assert.equal(entry.name, PLUGIN_NAME);
  assert.equal(entry.source.source, 'local');
  assert.equal(path.resolve(ROOT, entry.source.path), ROOT);
  assert.ok(entry.policy?.installation && entry.policy?.authentication && entry.category);

  const plugin = readJson('.codex-plugin/plugin.json');
  assert.equal(plugin.name, PLUGIN_NAME);
  assert.equal(plugin.version, pluginVersion);
  assert.equal(plugin.license, 'MIT');
  assert.equal(path.resolve(ROOT, plugin.skills), path.join(ROOT, 'skills'));
  assert.equal(plugin.hooks, undefined, 'the kit installs no hooks');
  assert.ok(plugin.interface?.displayName && plugin.interface?.shortDescription);
});

test('no hook files ship with the plugin', () => {
  for (const rel of ['hooks', 'hooks.json', '.claude-plugin/hooks.json', '.codex-plugin/hooks.json']) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), false, `${rel} must not exist`);
  }
});

// Generic leak rules. The release check runs the real list of private names separately.
const LEAK_RULES = [
  { id: 'key-shaped string', re: /\b(sk|sk-surf|surf)[-_][A-Za-z0-9]{20,}\b/ },
  { id: 'home directory path', re: /(\/Users|\/home)\/[a-z][\w.-]*\//i },
  { id: 'private hostname', re: /\b[a-z0-9-]+(\.[a-z0-9-]+)*\.(internal|corp|lan|intranet)\b/i },
  { id: 'private IPv4 address', re: /\b(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/ },
];

function findLeaks(text) {
  return LEAK_RULES.filter((rule) => rule.re.test(text)).map((rule) => rule.id);
}

test('leak rules catch made-up samples and allow public text', () => {
  const fakeKey = ['sk', 'surf', 'Q'.repeat(24)].join('-');
  assert.deepEqual(findLeaks(`export SURF_API_KEY=${fakeKey}`), ['key-shaped string']);
  assert.deepEqual(findLeaks('see /Users/alex/projects/app'), ['home directory path']);
  assert.deepEqual(findLeaks('https://api.example.internal/v1'), ['private hostname']);
  assert.deepEqual(findLeaks('db at 10.20.30.40'), ['private IPv4 address']);
  assert.deepEqual(findLeaks('open http://127.0.0.1:3000 and https://agents.asksurf.ai'), []);
});

test('distribution files pass the leak rules', () => {
  const files = [
    ...DIST_DOCS,
    '.claude-plugin/plugin.json',
    '.claude-plugin/marketplace.json',
    '.codex-plugin/plugin.json',
    '.agents/plugins/marketplace.json',
  ];
  for (const rel of files) assert.deepEqual(findLeaks(readText(rel)), [], rel);
});

function readSkillMetadataVersion(rel) {
  const match = /^metadata:\n(?:  .*\n)*?  version:\s*"?([^"\n]+)"?/m.exec(readText(rel));
  return match?.[1];
}

test('every npm ci in the docs runs without install scripts, and Node is 22.18+', () => {
  const templateDocs = TEMPLATE_NAMES.flatMap((name) => [`templates/${name}/README.md`, `templates/${name}/AGENTS.md`]).filter((rel) => fs.existsSync(path.join(ROOT, rel)));
  assert.ok(templateDocs.includes('templates/market/README.md'));
  for (const rel of [...DIST_DOCS, 'README.md', ...templateDocs]) {
    const text = readText(rel);
    for (const [line] of text.matchAll(/^.*\bnpm ci\b.*$/gm)) {
      for (const use of line.matchAll(/\bnpm ci\b[^`\n]*/g)) {
        assert.match(use[0], /--ignore-scripts/, `${rel}: ${line.trim()}`);
      }
    }
    assert.doesNotMatch(text, /Node(\.js)?\s+22\+|v22 or newer|older than 22[^.]/, `${rel}: require Node 22.18+`);
  }
});
