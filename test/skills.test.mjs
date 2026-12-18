import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { install, isEntry, supportedNode } from '../bin/install-skills.mjs';
import { makeTempDir, REPO_ROOT } from '../scripts/lib.mjs';

const names = ['surf-devkit', 'surf'];
const read = file => JSON.parse(fs.readFileSync(file));
const md = (dir, name) => path.join(dir, name, 'SKILL.md');
const marker = (dir, name) => path.join(dir, name, '.surf-devkit.json');
function put(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
}
function fixture(t) {
  const home = makeTempDir('kit-skills');
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const root = path.join(home, '.surf-devkit');
  const dest = path.join(home, '.agents/skills');
  const registry = path.join(root, 'installs.json');
  const run = () => { throw Object.assign(new Error(), { code: 'ENOENT' }); };
  const release = tag => {
    const dir = path.join(root, tag);
    for (const name of names) put(md(path.join(dir, 'skills'), name), tag + name);
    return dir;
  };
  const dir = release('v0.2.0');
  const next = release('v0.2.1');
  const apply = opts => install({ home, dir, run, dirs: [dest], ...opts });
  return { home, root, dest, registry, next, release, apply };
}

// Recovery consults clean local checkouts, independently of the marker.
function seal(dir) {
  const tag = path.basename(dir);
  put(path.join(dir, 'INSTALL.md'), 'fixture');
  put(path.join(dir, '.claude-plugin/plugin.json'), JSON.stringify({ version: tag.slice(1) }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], {
    cwd: dir, env: { HOME: dir, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' },
  });
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', 'https://github.com/asksurf-ai/surf-devkit.git');
  git('add', '-A');
  git('commit', '-qm', tag);
  git('tag', tag);
}

function check(dir, tag) {
  for (const name of names) {
    assert.equal(read(marker(dir, name)).tag, tag);
    assert.equal(fs.readFileSync(md(dir, name), 'utf8'), tag + name);
  }
}

test('aliases deduplicate by real path, identical refresh preserves inodes, upgrades reach every registered directory', t => {
  const { dest, registry, home, next, apply } = fixture(t);
  fs.mkdirSync(dest, { recursive: true });
  const alias = path.join(home, 'alias');
  const other = path.join(home, 'another/skills');
  fs.symlinkSync(dest, alias);
  const first = apply({ dirs: [alias, dest, other] });
  assert.deepEqual(first.errors, []);
  assert.equal(first.plugins.claude.status, 'not on PATH');
  assert.deepEqual(read(registry), { version: 1, dirs: [{ path: alias, real: dest }, { path: other, real: other }] });
  check(dest, 'v0.2.0');
  const inode = () => [registry, md(dest, 'surf'), marker(dest, 'surf-devkit')].map(p => fs.statSync(p).ino);
  const before = inode();
  assert.deepEqual(apply().dirs[0].changes, []);
  assert.deepEqual(inode(), before);
  assert.deepEqual(apply({ dirs: [], refresh: true, dir: next }).errors, []);
  for (const dir of [dest, other]) check(dir, 'v0.2.1');
  assert.equal(apply().dirs[0].skills.surf.status, 'newer');
  check(dest, 'v0.2.1');
});

test('refuse nested records, redirected directories, broken parent links and release-store aliases before copying', t => {
  const { dest, registry, home, root, apply } = fixture(t);
  const alias = path.join(home, 'alias');
  fs.symlinkSync(root, alias);
  fs.symlinkSync(path.join(home, 'missing'), path.join(home, 'broken'));
  for (const dir of [alias, alias + '/inner', dest + '/nested', path.dirname(dest), home + '/broken/sub']) {
    assert.ok(apply({ dirs: [dest, dir] }).errors.length, dir);
    assert.ok(!fs.existsSync(registry));
  }
  apply();
  assert.ok(apply({ dirs: [dest + '/nested'] }).errors.length);
  fs.renameSync(dest, dest + '-saved');
  fs.symlinkSync(root, dest);
  assert.ok(apply({ dirs: [], refresh: true }).errors.length);
});

test('preserve edits, extra files and symlinked files even with our marker', t => {
  const { dest, home, apply, next } = fixture(t);
  apply();
  put(md(dest, 'surf'), 'edited');
  put(path.join(dest, 'surf-devkit/custom'), 'custom');
  const result = apply({ dir: next });
  for (const name of names) assert.equal(result.dirs[0].skills[name].status, 'modified');
  assert.equal(fs.readFileSync(md(dest, 'surf'), 'utf8'), 'edited');
  const external = path.join(home, 'user');
  fs.renameSync(md(dest, 'surf'), external);
  fs.symlinkSync(external, md(dest, 'surf'));
  assert.equal(apply({ dir: next }).dirs[0].skills.surf.status, 'modified');
  assert.ok(fs.lstatSync(md(dest, 'surf')).isSymbolicLink());
});

for (const link of [true, false]) {
  test('existing independent surf stays in place alongside new surf-devkit, link=' + link, t => {
    const { dest, home, apply } = fixture(t);
    const dir = link ? home : dest;
    put(md(dir, 'surf'), 'my copy');
    if (link) {
      fs.mkdirSync(dest, { recursive: true });
      fs.symlinkSync(path.join(home, 'surf'), path.join(dest, 'surf'));
    }
    const result = apply();
    assert.deepEqual(result.errors, []);
    assert.match(result.dirs[0].note, /existing surf/);
    assert.equal(fs.readFileSync(md(dest, 'surf'), 'utf8'), 'my copy');
    assert.equal(read(marker(dest, 'surf-devkit')).tag, 'v0.2.0');
  });
}

// Use the actual two tagged blobs, without a release folder in HOME or any network.
function legacyCopy(dir, tag) {
  for (const name of ['surf', 'surf-app']) {
    put(md(dir, name), execFileSync('git', ['show', tag + ':skills/' + name + '/SKILL.md'], { cwd: REPO_ROOT }));
  }
}

for (const tag of ['v0.1.0', 'v0.1.1']) {
  test('migrate exact ' + tag + ' copies on scan and retain edited surf-app', t => {
    const { home, dest, apply, registry } = fixture(t);
    const other = path.join(home, '.gemini/config/skills');
    legacyCopy(dest, tag);
    legacyCopy(other, tag);
    fs.appendFileSync(md(other, 'surf-app'), 'changed');
    const result = apply({ refresh: true, dirs: [] });
    assert.deepEqual(result.errors, []);
    assert.equal(read(registry).dirs.length, 2);
    check(dest, 'v0.2.0');
    check(other, 'v0.2.0');
    assert.ok(!fs.existsSync(path.join(dest, 'surf-app')));
    assert.match(fs.readFileSync(md(other, 'surf-app'), 'utf8'), /changed$/);
  });
}

function inject(index, calls) {
  return new Proxy(fs, {
    get(target, method) {
      return (...args) => {
        calls.push(method);
        if (calls.length === index) throw new Error('injected ' + method);
        return target[method](...args);
      };
    },
  });
}

test('at every write, swap and cleanup failure old bytes remain until verified replacement and retry repairs both skills', t => {
  const sample = fixture(t);
  sample.apply();
  const calls = [];
  sample.apply({ dir: sample.next, io: inject(-1, calls) });
  assert.equal(calls.filter(c => c === 'renameSync').length, 4);
  for (let i = 1; i <= calls.length; ++i) {
    const { dest, next, apply } = fixture(t);
    apply();
    const result = apply({ dir: next, io: inject(i, []) });
    assert.match(result.errors[0], /injected/);
    for (const name of names) {
      const version = read(marker(dest, name)).tag;
      const file = fs.readFileSync(md(dest, name), 'utf8');
      assert.equal(file, version + name);
      const old = result.dirs[0]?.backups.find(p => p.endsWith('-' + name));
      if (old) assert.equal(fs.readFileSync(path.join(old, 'SKILL.md'), 'utf8'), 'v0.2.0' + name);
      if (version === 'v0.2.1' && calls[i - 1] !== 'rmSync') assert.ok(old);
    }
    if (result.dirs[0]?.backups.length) seal(path.join(path.dirname(next), 'v0.2.0'));
    assert.deepEqual(apply({ dir: next, dirs: [], refresh: true }).errors, []);
    check(dest, 'v0.2.1');
    assert.deepEqual(fs.readdirSync(dest).sort(), [...names].sort());
  }
});

test('failed atomic registry rename keeps previous JSON intact and the new directory untouched', t => {
  const { home, registry, apply } = fixture(t);
  apply();
  const before = fs.readFileSync(registry);
  const other = path.join(home, 'other');
  const io = { ...fs, renameSync(from, to) {
    assert.equal(to, registry);
    assert.equal(read(from).dirs.length, 2);
    throw new Error('disk full');
  } };
  assert.match(apply({ dirs: [other], io }).errors[0], /disk full/);
  assert.deepEqual(fs.readFileSync(registry), before);
  assert.deepEqual(fs.readdirSync(other), []);
  assert.deepEqual(apply({ dirs: [other] }).errors, []);
});

test('remove only kit entries from known v3 locks, keep a byte-for-byte timestamped backup including XDG override', t => {
  for (const xdg of [true, false]) {
    const { home, root, dest, apply } = fixture(t);
    legacyCopy(dest, 'v0.1.1');
    const env = xdg ? { XDG_STATE_HOME: home + '/state' } : {};
    const file = env.XDG_STATE_HOME ? home + '/state/skills/.skill-lock.json' : home + '/.agents/.skill-lock.json';
    const own = { sourceType: 'local', source: root + '/v0.1.1' };
    const foreign = { sourceType: 'github', source: 'some/repo' };
    const original = JSON.stringify({ version: 3, skills: { surf: own, 'surf-app': foreign, unrelated: own } });
    put(file, original);
    const { lock } = apply({ env });
    assert.deepEqual(lock.removed, ['surf']);
    assert.equal(fs.readFileSync(lock.backup, 'utf8'), original);
    assert.deepEqual(read(file).skills, { 'surf-app': foreign, unrelated: own });
    for (const invalid of ['broken', '{"version":4,"skills":{}}']) {
      put(file, invalid);
      assert.ok(apply({ env }).lock.note);
      assert.equal(fs.readFileSync(file, 'utf8'), invalid);
    }
  }
});

test('only local plugins can migrate, after the files and registry exist, and a failed marketplace removal resumes', t => {
  const { root, home, registry, apply } = fixture(t);
  let plugin = true, market = true, local = false, fail = true;
  const writes = [];
  function run(host, ...args) {
    if (host === 'codex') return '{"installed":[],"marketplaces":[]}';
    if (args[0] === 'list') return JSON.stringify(plugin ? [{ id: 'surf-devkit@surf-devkit', enabled: true, scope: 'user' }] : []);
    if (args[1] === 'list') return JSON.stringify(market ? [{ name: 'surf-devkit', source: local ? 'directory' : 'github', path: root + '/v0.1.1' }] : []);
    check(home + '/.claude/skills', 'v0.2.0');
    assert.ok(read(registry).dirs.some(d => d.real === home + '/.claude/skills'));
    writes.push(args[0]);
    if (args[0] === 'uninstall') plugin = false;
    else if (fail) throw new Error('interrupted');
    else market = false;
  }
  assert.equal(apply({ run }).plugins.claude.status, 'retained');
  assert.deepEqual(writes, []);
  local = true;
  assert.ok(apply({ run }).errors.length);
  fail = false;
  assert.deepEqual(apply({ run }).errors, []);
  assert.equal(market, false);
  assert.deepEqual(writes, ['uninstall', 'marketplace', 'marketplace']);
});

test('a backup-looking name alone cannot enroll an unrelated directory', t => {
  const { dest, apply } = fixture(t);
  put(md(dest, '.surf-devkit-backup-surf'), 'unrelated');
  assert.deepEqual(apply({ dirs: [], refresh: true }).dirs, []);
  assert.deepEqual(fs.readdirSync(dest), ['.surf-devkit-backup-surf']);
});

test('a concurrent edit of surf-app at retirement survives the rename and is reported', t => {
  const { dest, apply } = fixture(t);
  legacyCopy(dest, 'v0.1.1');
  const io = { ...fs, renameSync(from, to) {
    if (from === path.join(dest, 'surf-app')) put(path.join(from, 'SKILL.md'), 'new edit');
    fs.renameSync(from, to);
  } };
  assert.match(apply({ io }).errors[0], /Legacy skill changed/);
  assert.equal(fs.readFileSync(md(dest, 'surf-app'), 'utf8'), 'new edit');
  assert.equal(apply().dirs[0].skills['surf-app'].status, 'foreign');
});

function interruptedUpgrade(t) {
  const f = fixture(t);
  assert.deepEqual(f.apply().errors, []);
  const io = { ...fs, rmSync() { throw new Error('interrupted cleanup'); } };
  assert.match(f.apply({ dir: f.next, io }).errors[0], /interrupted cleanup/);
  check(f.dest, 'v0.2.1');
  seal(path.join(f.root, 'v0.2.0'));
  seal(f.next);
  const dir = f.release('v0.2.2');
  return { ...f, refresh: () => f.apply({ dirs: [], refresh: true, dir }) };
}

test('a v0.2.2 refresh can finish interrupted v0.2.1 cleanup and advance both skills', t => {
  const { dest, refresh } = interruptedUpgrade(t);
  assert.deepEqual(refresh().errors, []);
  check(dest, 'v0.2.2');
  assert.deepEqual(fs.readdirSync(dest).sort(), [...names].sort());
});

test('an unrecognized backup blocks cleanup even if its marker matches its own contents', t => {
  for (const kind of ['unknown', 'newer', 'edited']) {
    const { dest, apply, release } = interruptedUpgrade(t);
    const name = '.surf-devkit-backup-surf-devkit';
    const data = read(marker(dest, name));
    if (kind === 'unknown') data.tag = 'v0.1.9';
    if (kind === 'newer') {
      data.tag = 'v0.2.3';
      seal(release(data.tag));
      put(md(dest, name), data.tag + 'surf-devkit');
    }
    if (kind === 'edited') put(md(dest, name), 'user content');
    const content = fs.readFileSync(md(dest, name));
    data.files['SKILL.md'] = createHash('sha256').update(content).digest('hex');
    put(marker(dest, name), JSON.stringify(data));
    assert.match(apply({ dir: release('v0.2.1') }).errors[0] ?? '', /backup/i, kind);
    assert.deepEqual(fs.readFileSync(md(dest, name)), content);
  }
});

for (const host of ['claude', 'codex']) {
  test(host + ' local plugin migrates while the user keeps an independent surf', t => {
    const { root, home, dest, apply } = fixture(t);
    const claude = host === 'claude';
    const target = claude ? home + '/.claude/skills' : dest;
    put(md(target, 'surf'), 'personal');
    const source = root + '/v0.1.1';
    const id = 'surf-devkit@surf-devkit';
    let installed = true;
    function run(client, action, verb) {
      if (client !== host) throw Object.assign(new Error(), { code: 'ENOENT' });
      if (action === 'list') {
        const entries = installed ? [{ id, pluginId: id, scope: 'user', enabled: true, installed: true }] : [];
        return JSON.stringify(claude ? entries : { installed: entries });
      }
      if (verb === 'list') {
        const entries = installed ? [{ name: 'surf-devkit', source: 'directory', path: source,
          marketplaceSource: { sourceType: 'local', source } }] : [];
        return JSON.stringify(claude ? entries : { marketplaces: entries });
      }
      assert.equal(read(marker(target, 'surf-devkit')).tag, 'v0.2.0');
      assert.equal(action, claude ? 'uninstall' : 'remove');
      installed = false; // This host also removes the marketplace.
    }
    const result = apply({ run, dirs: [], refresh: true });
    assert.deepEqual(result.errors, []);
    assert.equal(result.plugins[host].status, 'migrated');
    assert.equal(installed, false);
    assert.match(result.dirs[0].note, /existing surf/);
    assert.equal(fs.readFileSync(md(target, 'surf'), 'utf8'), 'personal');
    assert.ok(!fs.existsSync(root + '/.pending-' + host + '.json'));
  });
}

for (const kept of ['surf', 'surf-app']) {
  test('copy migration keeps user ' + kept + ' and its lock entry only', t => {
    const { root, dest, home, apply } = fixture(t);
    legacyCopy(dest, 'v0.1.1');
    put(md(dest, kept), 'personal');
    const file = home + '/.agents/.skill-lock.json';
    const local = { sourceType: 'local', source: root + '/v0.1.1' };
    put(file, JSON.stringify({ version: 3, skills: { surf: local, 'surf-app': local } }));
    const result = apply({ dirs: [], refresh: true });
    assert.deepEqual(result.errors, []);
    assert.equal(read(marker(dest, 'surf-devkit')).tag, 'v0.2.0');
    assert.equal(fs.readFileSync(md(dest, kept), 'utf8'), 'personal');
    if (kept === 'surf') {
      assert.match(result.dirs[0].note, /existing surf/);
      assert.ok(!fs.existsSync(md(dest, 'surf-app')));
    } else check(dest, 'v0.2.0');
    assert.deepEqual(read(file).skills, { [kept]: local });
    assert.deepEqual(apply().lock.removed, []);
  });
}

test('reclaim only empty or provable stages of dead processes, including before the marker write', t => {
  const { dest, next, apply } = fixture(t);
  apply();
  seal(path.join(path.dirname(next), 'v0.2.0'));
  const stage = suffix => path.join(dest, '.surf-devkit-stage-99999999-surf-' + suffix);
  const live = path.join(dest, '.surf-devkit-stage-' + process.pid + '-surf-abc123');
  fs.mkdirSync(live);
  fs.mkdirSync(stage('empty1'));
  put(path.join(stage('bytes1'), 'SKILL.md'), 'v0.2.0surf');
  fs.cpSync(path.join(dest, 'surf'), stage('whole1'), { recursive: true });
  put(path.join(stage('edits1'), 'SKILL.md'), 'custom');
  fs.symlinkSync(path.join(dest, 'surf'), stage('links1'));
  const result = apply({ dir: next });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.dirs[0].backups.sort(), [stage('edits1'), stage('links1')]);
  assert.ok(fs.existsSync(live));
  assert.ok(fs.lstatSync(stage('links1')).isSymbolicLink());
  for (const suffix of ['empty1', 'bytes1', 'whole1']) assert.ok(!fs.existsSync(stage(suffix)));
});

test('bad passive paths are reported while explicit and recorded paths still fail closed', t => {
  const { dest, home, apply } = fixture(t);
  const other = home + '/custom';
  const gemini = home + '/.gemini/config/skills';
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.symlinkSync(home + '/missing', dest);
  put(gemini, 'a file');
  const result = apply({ dirs: [other], env: { DSH_HOME: 'relative' } });
  assert.deepEqual(result.errors, []);
  check(other, 'v0.2.0');
  for (const p of [dest, gemini, 'relative/skills']) assert.ok(JSON.stringify(result).includes(p), p);
  for (const p of [dest, gemini, 'relative/skills']) assert.ok(apply({ dirs: [p] }).errors.length);
  fs.renameSync(other, other + '-moved');
  put(other, 'no longer a directory');
  assert.ok(apply({ dirs: [], refresh: true }).errors.length);
});

test('absent plugins clear pending receipts and corrupt receipts cannot authorize removal', t => {
  const { root, apply } = fixture(t);
  const pending = root + '/.pending-claude.json';
  put(pending, JSON.stringify({ source: root + '/v0.1.1' }));
  let markets = [];
  function run(host, action) {
    if (host === 'codex') return '{"installed":[],"marketplaces":[]}';
    return JSON.stringify(action === 'list' ? [] : markets);
  }
  assert.equal(apply({ run }).plugins.claude.status, 'absent');
  assert.ok(!fs.existsSync(pending));
  markets = [{ name: 'surf-devkit', source: 'directory', path: root + '/v0.1.1' }];
  put(pending, '{broken');
  const state = apply({ run }).plugins.claude;
  assert.equal(state.status, 'retained');
  assert.ok(state.note);
  assert.equal(fs.readFileSync(pending, 'utf8'), '{broken');
});

test('failed retirement or lock writes keep migration evidence until a retry succeeds', t => {
  // A retry in the same millisecond must not collide with the first backup.
  t.mock.method(Date, 'now', () => 1700000000000);
  for (const fail of ['retire', 'backup', 'commit']) {
    const { dest, home, root, apply } = fixture(t);
    legacyCopy(dest, 'v0.1.1');
    const file = home + '/.agents/.skill-lock.json';
    const local = { sourceType: 'local', source: root + '/v0.1.1' };
    const original = JSON.stringify({ version: 3, skills: { surf: local, 'surf-app': local } });
    put(file, original);
    const io = {
      ...fs,
      renameSync(from, to) {
        if ((fail === 'retire' && from === path.join(dest, 'surf-app')) ||
            (fail === 'commit' && to === file)) throw new Error('injected ' + fail);
        fs.renameSync(from, to);
      },
      writeFileSync(p, ...args) {
        if (fail === 'backup' && p.endsWith('.bak')) throw new Error('injected ' + fail);
        fs.writeFileSync(p, ...args);
      },
    };
    assert.match(apply({ io }).errors[0], /injected/);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
    const result = apply({ dirs: [], refresh: true });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.lock.removed, ['surf', 'surf-app']);
    assert.deepEqual(read(file).skills, {});
    const backups = fs.readdirSync(path.dirname(file)).filter(p => p.endsWith('.bak'));
    assert.equal(backups.length, fail === 'commit' ? 2 : 1);
    for (const backup of backups) assert.equal(fs.readFileSync(path.join(path.dirname(file), backup), 'utf8'), original);
    assert.deepEqual(fs.readdirSync(dest).sort(), [...names].sort());
  }
});

test('the installer accepts exactly the Node versions INSTALL.md step 2 accepts', () => {
  for (const v of ['22.18.0', '22.20.1', '23.3.0', '24.0.0', '24.18.0', '25.1.0']) assert.equal(supportedNode(v), true, v);
  for (const v of ['20.17.0', '21.7.3', '22.8.0', '22.17.9']) assert.equal(supportedNode(v), false, v);
});

// Node before 22.18 and 24.2 has no import.meta.main; the CLI must still run there
// (and refuse old versions loudly) instead of exiting 0 without doing anything.
test('the installer finds its own entry with or without import.meta.main', t => {
  const dir = makeTempDir('kit-entry');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'install-skills.mjs');
  put(file, '');
  fs.symlinkSync(file, path.join(dir, 'link.mjs'));
  assert.equal(isEntry(true, undefined, file), true);
  assert.equal(isEntry(false, file, file), false);
  assert.equal(isEntry(undefined, file, file), true);
  assert.equal(isEntry(undefined, path.join(dir, 'link.mjs'), file), true);
  put(path.join(dir, 'other.mjs'), '');
  assert.equal(isEntry(undefined, path.join(dir, 'other.mjs'), file), false);
  assert.equal(isEntry(undefined, path.join(dir, 'missing.mjs'), file), false);
  assert.equal(isEntry(undefined, undefined, file), false);
  // With -e or -p, argv[1] is only an argument of the evaluated code, which may import this file.
  for (const flags of [['-e'], ['--input-type=module', '--eval'], ['--eval=x'], ['-p'], ['--print'], ['-pe']]) {
    assert.equal(isEntry(undefined, file, file, flags), false, flags.join(' '));
  }
  assert.equal(isEntry(undefined, file, file, ['--no-warnings', '--require', 'x']), true);
});

// The real CLI, with process.versions.node reporting an old Node.
test('the installer CLI refuses Node older than 22.18 with an error', t => {
  const home = makeTempDir('kit-old-node');
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const old = 'data:text/javascript,Object.defineProperty(process,"versions",{value:{...process.versions,node:"22.8.0"}})';
  const r = spawnSync(process.execPath, ['--import', old, path.join(REPO_ROOT, 'bin/install-skills.mjs'),
    '--dir', path.join(home, 'skills'), '--json'], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(JSON.parse(r.stdout).errors[0], /Node 22\.8\.0 is older than 22\.18/);
  assert.deepEqual(fs.readdirSync(home), []);
});
