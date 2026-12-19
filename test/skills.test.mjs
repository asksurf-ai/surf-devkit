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

test('refuse nested explicit requests, broken parent links and release-store aliases before copying', t => {
  const { dest, registry, home, root, apply } = fixture(t);
  const alias = path.join(home, 'alias');
  fs.symlinkSync(root, alias);
  fs.symlinkSync(path.join(home, 'missing'), path.join(home, 'broken'));
  for (const dir of [alias, alias + '/inner', dest + '/nested', path.dirname(dest), home + '/broken/sub']) {
    assert.ok(apply({ dirs: [dest, dir] }).errors.length, dir);
    assert.ok(!fs.existsSync(registry));
  }
  apply();
  fs.renameSync(dest, dest + '-saved');
  fs.symlinkSync(root, dest);
  const result = apply({ dirs: [], refresh: true });
  assert.deepEqual(result.errors, []);
  const movedNote = 'Skipped ' + dest + '. Recorded directory moved. Rerun step 5 to register its new location.';
  assert.deepEqual(result.dirs, [{ dir: dest, skills: {}, changes: [], backups: [], note: movedNote }]);
  assert.ok(result.notes.includes(movedNote));
  assert.deepEqual(read(registry).dirs, [{ path: dest, real: dest }]);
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

test('bad passive and recorded paths are reported while explicit paths still fail closed', t => {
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
  const retry = apply({ dirs: [], refresh: true });
  assert.deepEqual(retry.errors, []);
  assert.ok(retry.notes.some(n => n.includes(other) && /Expected a directory/.test(n)));
  assert.equal(fs.readFileSync(other, 'utf8'), 'no longer a directory');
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

test('malformed, store and overlapping records remain in order but cannot block other installs', t => {
  const { dest, home, root, registry, next, apply } = fixture(t);
  apply();
  const nested = dest + '/sub';
  put(md(nested, 'surf'), 'mine');
  const records = [...read(registry).dirs, { path: nested, real: nested, extra: 1 },
    null, { path: home + '/broken' }, { path: root, real: root }];
  put(registry, JSON.stringify({ version: 1, dirs: records }));
  const other = home + '/other';
  const result = apply({ dirs: [other], refresh: true, dir: next });
  assert.deepEqual(result.errors, []);
  assert.equal(result.notes.length, 4);
  assert.ok(result.notes.some(s => s.includes(nested) && /Overlapping/.test(s)));
  assert.ok(result.notes.some(s => s.includes(root) && /release store/.test(s)));
  assert.deepEqual(read(registry).dirs, [...records, { path: other, real: other }]);
  const activeDirs = result.dirs.filter(d => Object.keys(d.skills).length);
  const skippedDirs = result.dirs.filter(d => !Object.keys(d.skills).length);
  assert.deepEqual(activeDirs.map(d => d.dir).sort(), [other, dest].sort());
  assert.deepEqual(skippedDirs.map(d => d.dir).sort(), [nested, 'installs.json dirs[2]', home + '/broken', root].sort());
  for (const item of skippedDirs) {
    assert.deepEqual(item.skills, {});
    assert.deepEqual(item.changes, []);
    assert.deepEqual(item.backups, []);
    assert.ok(result.notes.includes(item.note), item.note);
  }
  check(dest, 'v0.2.1');
  check(other, 'v0.2.1');
  assert.equal(fs.readFileSync(md(nested, 'surf'), 'utf8'), 'mine');
  assert.ok(!fs.existsSync(md(nested, 'surf-devkit')));
  assert.ok(!fs.existsSync(md(root, 'surf-devkit')));
});

test('after quarantine but before registry commit, retry rediscovers every step 5 location and DSH override', t => {
  const { root, home, registry, next, apply } = fixture(t);
  const doc = fs.readFileSync(path.join(REPO_ROOT, 'INSTALL.md'), 'utf8');
  const table = doc.split('| Agent | User skills folder |')[1].split('\n\n')[0];
  const dirs = [...table.matchAll(/`~(\/[^\n`]+\/skills)`/g)].map(m => home + m[1]);
  assert.ok(dirs.includes(home + '/.workbuddy/skills'));
  const env = { DSH_HOME: home + '/custom-dsh' };
  dirs.push(env.DSH_HOME + '/skills');
  assert.deepEqual(apply({ dirs, env }).errors, []);
  put(registry, '{');
  const io = { ...fs, renameSync(from, to) {
    if (to === registry) throw new Error('interrupted before registry commit');
    fs.renameSync(from, to);
  } };
  const refresh = opts => apply({ dirs: [], refresh: true, env, dir: next, ...opts });
  assert.match(refresh({ io }).errors[0], /interrupted/);
  assert.ok(!fs.existsSync(registry));
  const invalid = () => fs.readdirSync(root).filter(p => p.startsWith('installs.json.invalid-'));
  assert.equal(invalid().length, 1);
  assert.equal(fs.readFileSync(path.join(root, invalid()[0]), 'utf8'), '{');
  for (const p of dirs) check(p, 'v0.2.0');
  assert.deepEqual(refresh().errors, []);
  assert.deepEqual(read(registry).dirs.map(r => r.real).sort(), dirs.sort());
  for (const p of dirs) check(p, 'v0.2.1');
  assert.deepEqual(refresh().dirs.flatMap(d => d.changes), []);
  assert.equal(invalid().length, 1);
});

test('invalid registry shapes and non-files are renamed without overwriting same-second backups', t => {
  const { home, root, registry, apply } = fixture(t);
  t.mock.method(Date, 'now', () => Date.UTC(2026, 11, 19));
  const refresh = () => apply({ dirs: [], refresh: true });
  const saved = registry + '.invalid-20261219T00000';
  fs.mkdirSync(registry);
  put(registry + '/keep', 'mine');
  assert.deepEqual(refresh().errors, []);
  assert.deepEqual(read(registry), { version: 1, dirs: [] });
  const dsh = home + '/.dsh/skills';
  apply({ dirs: [dsh] });
  for (const data of [{ version: 2, dirs: [] }, { version: 1, dirs: {} }]) {
    put(registry, JSON.stringify(data));
    assert.deepEqual(refresh().errors, []);
    assert.deepEqual(read(registry).dirs, [{ path: dsh, real: dsh }]);
  }
  assert.equal(fs.readdirSync(root).filter(f => f.includes('.invalid-')).length, 3);
  assert.equal(fs.readFileSync(saved + '0Z/keep', 'utf8'), 'mine');
  assert.deepEqual(read(saved + '1Z'), { version: 2, dirs: [] });
  assert.deepEqual(read(saved + '2Z'), { version: 1, dirs: {} });
});

test('only a ready host migrates, even with a real error elsewhere and an edited kit in the other host', t => {
  const { root, home, dest, apply, next } = fixture(t);
  const claude = home + '/.claude/skills';
  const broken = home + '/broken';
  apply({ dirs: [claude, broken] });
  put(md(claude, 'surf-devkit'), 'edited');
  put(md(broken, '.surf-devkit-backup-surf'), 'unknown');
  const source = root + '/v0.1.1';
  const id = 'surf-devkit@surf-devkit';
  const removed = [];
  function run(host, action, verb) {
    const installed = !removed.includes(host);
    if (action === 'list') {
      const entries = installed ? [{ id, pluginId: id, installed, enabled: true, scope: 'user' }] : [];
      return JSON.stringify(host === 'claude' ? entries : { installed: entries });
    }
    if (verb === 'list') {
      const entries = installed ? [{ name: 'surf-devkit', source: 'directory', path: source,
        marketplaceSource: { sourceType: 'local', source } }] : [];
      return JSON.stringify(host === 'claude' ? entries : { marketplaces: entries });
    }
    removed.push(host);
  }
  const result = apply({ run, dirs: [], refresh: true, dir: next });
  assert.match(result.errors[0], /Unverified backup/);
  assert.deepEqual(removed, ['codex']);
  assert.equal(result.plugins.claude.status, 'pending');
  assert.equal(result.plugins.codex.status, 'migrated');
  assert.equal(fs.readFileSync(md(claude, 'surf-devkit'), 'utf8'), 'edited');
  check(dest, 'v0.2.1');
});

for (const failShared of [true, false]) {
  test('lock and backups follow only their own directory on I/O failure, shared failure=' + failShared, t => {
    const { home, root, dest, apply } = fixture(t);
    const other = home + '/.gemini/config/skills';
    const [bad, good] = failShared ? [dest, other] : [other, dest];
    for (const p of [bad, good]) legacyCopy(p, 'v0.1.1');
    const file = home + '/.agents/.skill-lock.json';
    const local = { sourceType: 'local', source: root + '/v0.1.1' };
    const skills = { surf: local, 'surf-app': local };
    put(file, JSON.stringify({ version: 3, skills }));
    const io = { ...fs, renameSync(from, to) {
      if (from === bad + '/surf-app') throw new Error('retirement failed');
      fs.renameSync(from, to);
    } };
    const result = apply({ dirs: [], refresh: true, io });
    assert.deepEqual(result.errors, ['retirement failed']);
    assert.deepEqual(read(file).skills, failShared ? skills : {});
    assert.ok(fs.existsSync(bad + '/.surf-devkit-backup-surf'));
    assert.deepEqual(fs.readdirSync(good).sort(), [...names].sort());
    assert.deepEqual(apply({ dirs: [], refresh: true }).errors, []);
    assert.deepEqual(read(file).skills, {});
    assert.deepEqual(fs.readdirSync(bad).sort(), [...names].sort());
  });
}

test('recovery requires a kit marker outside the legacy scan and still migrates legacy locations', t => {
  const { home, dest, registry, apply } = fixture(t);
  const foreign = home + '/.workbuddy/skills';
  legacyCopy(foreign, 'v0.1.1');
  legacyCopy(dest, 'v0.1.1');
  put(registry, '{');
  const result = apply({ dirs: [], refresh: true });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(read(registry).dirs, [{ path: dest, real: dest }]);
  assert.deepEqual(fs.readdirSync(foreign).sort(), ['surf', 'surf-app']);
  check(dest, 'v0.2.0');
});

test('an edit during replacement is an error, never the note for a pre-existing edit', t => {
  const { dest, next, apply } = fixture(t);
  apply();
  const io = { ...fs, renameSync(from, to) {
    fs.renameSync(from, to);
    if (to === dest + '/surf-devkit') fs.appendFileSync(md(dest, 'surf-devkit'), 'edited');
  } };
  const result = apply({ dir: next, io });
  assert.match(result.errors[0], /Verification failed/);
  assert.equal(result.dirs[0].note, undefined);
  assert.equal(fs.readFileSync(md(dest, 'surf-devkit'), 'utf8'), 'v0.2.1surf-devkitedited');
});

// Seed the spelling written by older installers, independently of how new
// registrations are normalized. The same target can have several aliases.
function redirect(registry, p, target, spelling) {
  const record = { path: spelling, real: p };
  put(registry, JSON.stringify({ version: 1, dirs: [record] }));
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.symlinkSync(target, p);
  return record;
}

function pendingClaude(root) {
  const removed = [];
  function run(host, action, verb) {
    if (host !== 'claude') throw Object.assign(new Error(), { code: 'ENOENT' });
    if (removed.length) return '[]';
    if (action === 'list') return JSON.stringify([{ id: 'surf-devkit@surf-devkit', enabled: true, scope: 'user' }]);
    if (verb === 'list') return JSON.stringify([{ name: 'surf-devkit', source: 'directory', path: root + '/v0.1.1' }]);
    removed.push(action);
  }
  return { run, removed };
}

for (const variant of ['trailing slash', 'another alias', 'malformed path with duplicate slashes']) {
  test('directory matching: Claude retains the plugin and leaves unrelated files alone for ' + variant, t => {
    const { home, root, registry, next, apply } = fixture(t);
    const claude = home + '/.claude/skills';
    const unrelated = home + '/unrelated';
    put(unrelated + '/notes.txt', 'mine');
    const p = variant === 'another alias' ? home + '/alias' : claude;
    const record = redirect(registry, p, unrelated, p + '/');
    if (p !== claude) {
      fs.mkdirSync(path.dirname(claude));
      fs.symlinkSync(unrelated, claude);
    }
    if (variant.startsWith('malformed')) {
      delete record.real;
      record.path = home + (process.platform === 'darwin' ? '/.Claude//skills/' : '/.claude//skills/');
      put(registry, JSON.stringify({ version: 1, dirs: [record] }));
    }
    const { run, removed } = pendingClaude(root);
    const result = apply({ dirs: [], refresh: true, dir: next, run });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(fs.readdirSync(unrelated), ['notes.txt']);
    assert.equal(fs.readFileSync(unrelated + '/notes.txt', 'utf8'), 'mine');
    assert.equal(result.plugins.claude.status, 'retained');
    assert.deepEqual(removed, []);
    assert.deepEqual(read(registry).dirs, [record]);
    assert.ok(result.notes.some(note => note.includes(record.path)));
  });
}

for (const variant of ['trailing slash', 'another alias', 'macOS case variant']) {
  test('directory matching: legacy scan leaves a redirected directory untouched for ' + variant, t => {
    if (variant === 'macOS case variant' && process.platform !== 'darwin') return t.skip('macOS path case folding only');
    const { home, dest, registry, next, apply } = fixture(t);
    const moved = home + '/dotfiles';
    assert.deepEqual(apply().errors, []);
    fs.renameSync(dest, moved);
    const file = md(moved, 'surf-app');
    const bytes = execFileSync('git', ['show', 'v0.1.1:skills/surf-app/SKILL.md'], { cwd: REPO_ROOT });
    put(file, bytes);
    const p = variant === 'another alias' ? home + '/alias' : dest;
    const spelling = variant === 'macOS case variant' ? home + '/.Agents/skills' : p + '/';
    if (variant === 'macOS case variant' && !fs.existsSync(home + '/.Agents')) {
      fs.symlinkSync(home + '/.agents', home + '/.Agents');
    }
    const record = redirect(registry, p, moved, spelling);
    if (p !== dest) fs.symlinkSync(moved, dest);
    const result = apply({ dirs: [], refresh: true, dir: next });
    assert.deepEqual(result.errors, []);
    assert.ok(result.notes.some(note => /Recorded directory moved/.test(note)));
    assert.ok(fs.existsSync(file), 'legacy surf-app must survive');
    assert.deepEqual(fs.readFileSync(file), bytes);
    check(moved, 'v0.2.0');
    assert.deepEqual(read(registry).dirs, [record]);
  });
}

for (const variant of ['recorded slash', 'explicit slash', 'explicit real path']) {
  test('directory matching: step 5 replaces the moved record for ' + variant, t => {
    const { home, dest, registry, next, apply } = fixture(t);
    const moved = home + '/dotfiles';
    fs.mkdirSync(moved);
    redirect(registry, dest, moved, variant === 'recorded slash' ? dest + '/' : dest);
    const request = variant === 'explicit real path' ? moved : variant === 'explicit slash' ? dest + '/' : dest;
    const result = apply({ dirs: [request], dir: next });
    assert.deepEqual(result.errors, []);
    check(moved, 'v0.2.1');
    assert.deepEqual(read(registry).dirs, [{ path: path.resolve(request), real: moved }]);
    const retry = apply({ dirs: [], refresh: true, dir: next });
    assert.deepEqual(retry.errors, []);
    assert.deepEqual(retry.notes, []);
    assert.deepEqual(retry.dirs.map(d => d.changes), [[]]);
  });
}

test('directory matching: store a resolved path for new registrations', t => {
  const { home, dest, registry, apply } = fixture(t);
  assert.deepEqual(apply({ dirs: [home + '/.agents//skills/'] }).errors, []);
  assert.deepEqual(read(registry).dirs, [{ path: dest, real: dest }]);
});

for (const variant of ['deleted folder', 'deleted folder with different case']) {
  test('directory matching: no reinstall note when a plugin recreates a ' + variant, t => {
    const mixed = variant.endsWith('different case');
    if (mixed && process.platform !== 'darwin') return t.skip('macOS path case folding only');
    const { home, root, registry, apply } = fixture(t);
    const claude = home + '/.claude/skills';
    const record = { path: mixed ? home + '/.Claude/skills/' : claude, real: claude };
    put(registry, JSON.stringify({ version: 1, dirs: [record] }));
    const { run, removed } = pendingClaude(root);
    const result = apply({ dirs: [], refresh: true, run });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(removed, ['uninstall']);
    assert.equal(result.plugins.claude.status, 'migrated');
    check(claude, 'v0.2.0');
    assert.deepEqual(read(registry).dirs, [{ path: claude, real: claude }]);
    assert.deepEqual(result.notes, []);
  });
}

function pendingCodex(root) {
  const source = root + '/v0.1.1';
  const id = 'surf-devkit@surf-devkit';
  const removed = [];
  function run(host, action, verb) {
    if (host !== 'codex') throw Object.assign(new Error(), { code: 'ENOENT' });
    const installed = !removed.length;
    if (action === 'list') {
      return JSON.stringify({ installed: installed ? [{ id, pluginId: id, installed, enabled: true, scope: 'user' }] : [] });
    }
    if (verb === 'list') {
      return JSON.stringify({ marketplaces: installed ? [{ name: 'surf-devkit', source: 'directory', path: source,
        marketplaceSource: { sourceType: 'local', source } }] : [] });
    }
    removed.push(action);
  }
  return { run, removed };
}

function ownLock(home, root) {
  const file = home + '/.agents/.skill-lock.json';
  const local = { sourceType: 'local', source: root + '/v0.1.1' };
  put(file, JSON.stringify({ version: 3, skills: { surf: local, 'surf-app': local } }));
  return file;
}

test('directory matching: a moved record that now links to another registered folder does not block it', t => {
  const { home, root, dest, registry, next, apply } = fixture(t);
  const claude = home + '/.claude/skills';
  legacyCopy(dest, 'v0.1.1');
  const lock = ownLock(home, root);
  fs.mkdirSync(path.dirname(claude));
  fs.symlinkSync(dest, claude);
  const dirs = [{ path: dest, real: dest }, { path: claude, real: claude }];
  put(registry, JSON.stringify({ version: 1, dirs }));
  const { run, removed } = pendingCodex(root);
  const result = apply({ dirs: [], refresh: true, dir: next, run });
  assert.deepEqual(result.errors, []);
  assert.ok(result.notes.some(note => note.includes(claude) && /moved/.test(note)));
  assert.equal(result.plugins.codex.status, 'migrated');
  assert.notDeepEqual(removed, []);
  check(dest, 'v0.2.1');
  assert.deepEqual(read(lock).skills, {});
  assert.deepEqual(fs.readdirSync(dest).sort(), [...names].sort());
  assert.deepEqual(read(registry).dirs, dirs);
});

test('directory matching: the lock follows the shared folder when only its own record moved', t => {
  const { home, root, dest, registry, next, apply } = fixture(t);
  const dotfiles = home + '/dotfiles';
  legacyCopy(dotfiles, 'v0.1.1');
  fs.mkdirSync(path.dirname(dest));
  fs.symlinkSync(dotfiles, dest);
  const lock = ownLock(home, root);
  const dirs = [{ path: dest, real: dest }, { path: dotfiles, real: dotfiles }];
  put(registry, JSON.stringify({ version: 1, dirs }));
  const result = apply({ dirs: [], refresh: true, dir: next });
  assert.deepEqual(result.errors, []);
  assert.ok(result.notes.some(note => note.includes(dest) && /moved/.test(note)));
  check(dotfiles, 'v0.2.1');
  // The retired copies are the only proof of these lock entries, so they
  // must never be deleted while the entries stay.
  assert.deepEqual(read(lock).skills, {});
  assert.deepEqual(fs.readdirSync(dotfiles).sort(), [...names].sort());
});

test('one-time registry notes stay top-level only and do not add empty report.dirs entries', t => {
  const { home, dest, registry, next, apply } = fixture(t);
  const gone = home + '/.trae/skills';
  const parent = home + '/.qoder';
  const child = parent + '/skills';
  const movedFrom = home + '/.claude/skills';
  const movedTo = home + '/dotfiles-claude';
  assert.deepEqual(apply({ dirs: [dest, gone, parent, movedFrom] }).errors, []);

  // Missing directory -> one-time removal note, no dirs item.
  fs.rmSync(gone, { recursive: true });
  // Moved directory re-registered explicitly -> one-time re-registered note, no empty dirs item.
  fs.renameSync(movedFrom, movedTo);
  fs.symlinkSync(movedTo, movedFrom);
  // Explicit child supersedes recorded parent -> one-time removed overlapping note, no empty dirs item.
  const result = apply({ dirs: [child, movedFrom], refresh: true, dir: next });
  assert.deepEqual(result.errors, []);
  assert.ok(result.notes.some(n => n.includes(gone) && /Removed missing/.test(n)));
  assert.ok(result.notes.some(n => n.includes(parent) && /Removed overlapping/.test(n)));
  assert.ok(result.notes.some(n => n.includes(movedFrom) && /Re-registered/.test(n)));
  assert.equal(result.dirs.filter(d => Object.keys(d.skills).length === 0).length, 0);

  // Invalid registry renamed -> one-time recovery note, no empty dirs item.
  put(registry, '{broken');
  const recovered = apply({ dirs: [], refresh: true, dir: next });
  assert.deepEqual(recovered.errors, []);
  assert.ok(recovered.notes.some(n => /Saved invalid registry/.test(n)));
  assert.equal(recovered.dirs.filter(d => Object.keys(d.skills).length === 0).length, 0);
});
