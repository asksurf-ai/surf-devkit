import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { install } from '../bin/install-skills.mjs';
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
  return { home, root, dest, registry, next, apply };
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
  const { home, root, apply } = fixture(t);
  for (const env of [{}, { XDG_STATE_HOME: home + '/state' }]) {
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
