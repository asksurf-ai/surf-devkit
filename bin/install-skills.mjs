#!/usr/bin/env node
import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal, parseArgs } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRelease, compareVersions, TAG } from './release.mjs';
import { localRelease, scanPlugin } from './migrate-plugins.mjs';
import legacy from './legacy-skills.json' with { type: 'json' };

const KIT = 'surf-devkit';
const SKILLS = [KIT, 'surf'];
const MARKER = '.surf-devkit.json';
const MD = 'SKILL.md'; // All releases so far ship exactly this one file per skill.
const stat = p => fs.lstatSync(p, { throwIfNoEntry: false });
const hash = data => createHash('sha256').update(data).digest('hex');
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const json = value => JSON.stringify(value, null, 2) + '\n';
const backup = (dir, name) => path.join(dir, '.surf-devkit-backup-' + name);

function atomic(file, data, io) {
  const temp = file + '.' + randomUUID();
  try {
    io.writeFileSync(temp, json(data), { flag: 'wx', mode: 0o600 });
    io.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

// Resolve existing ancestors before making anything. realpath on a dangling
// link throws, even if the link is several levels above the requested dir.
function physical(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || p.split(path.sep).includes('..')) {
    throw new Error('Expected an absolute skills directory without ..');
  }
  const rest = [];
  let base = path.resolve(p);
  while (!stat(base)) {
    rest.unshift(path.basename(base));
    base = path.dirname(base);
  }
  const real = fs.realpathSync.native(base);
  if (!stat(real).isDirectory()) throw new Error('Expected a directory at ' + base);
  return path.join(real, ...rest);
}

function overlaps(a, b) {
  const key = s => process.platform === 'linux' ? s : s.normalize().toLowerCase();
  a = key(a);
  b = key(b);
  return a === b || a.startsWith(b + path.sep) || b.startsWith(a + path.sep) || a === '/' || b === '/';
}

function inspect(dir, name, tag) {
  const entry = stat(dir);
  if (!entry) return { status: 'missing' };
  if (!entry.isDirectory()) return { status: 'foreign' };
  const marker = path.join(dir, MARKER);
  const marked = stat(marker);
  const files = fs.readdirSync(dir).sort();
  const md = path.join(dir, MD);
  if (!marked) {
    if (equal(files, [MD]) && stat(md)?.isFile()) {
      const digest = hash(fs.readFileSync(md));
      for (const [version, skills] of Object.entries(legacy)) {
        if (skills[name]?.[MD] === digest) return { status: 'legacy', tag: version };
      }
    }
    return { status: 'foreign' };
  }
  if (!marked.isFile() || name === 'surf-app') return { status: 'foreign' };
  let data;
  try { data = read(marker); } catch { return { status: 'invalid marker' }; }
  if (data?.kit !== KIT || data.skill !== name || typeof data.tag !== 'string' || !TAG.test(data.tag)) {
    return { status: 'invalid marker' };
  }
  if (!equal(files, [MARKER, MD]) || !stat(md)?.isFile() || !equal(data.files, { [MD]: hash(fs.readFileSync(md)) })) {
    return { status: 'modified', tag: data.tag };
  }
  const order = compareVersions(data.tag, tag);
  return { status: order === 0 ? 'current' : order < 0 ? 'older' : 'newer', tag: data.tag, files: data.files };
}

const replaceable = s => ['older', 'legacy'].includes(s.status);

function releaseSkills(dir) {
  const sources = {};
  for (const name of SKILLS) {
    const source = path.join(dir, 'skills', name);
    const file = path.join(source, MD);
    if (fs.realpathSync.native(file) !== file || !stat(file).isFile() || !equal(fs.readdirSync(source), [MD])) {
      throw new Error('Unexpected release files for ' + name);
    }
    const content = fs.readFileSync(file);
    sources[name] = { content, files: { [MD]: hash(content) } };
  }
  return sources;
}

// A leftover directory has no live transaction to vouch for it. Check its
// bytes against a release, even when its own marker is internally consistent.
function knownCopies(root, tag, sources) {
  const releases = new Map([[tag, sources]]);
  function matches(version, name, files) {
    if (!releases.has(version)) {
      const dir = path.join(root, version);
      try {
        checkRelease(dir, version);
        releases.set(version, releaseSkills(dir));
      } catch { releases.set(version, null); }
    }
    return equal(files, releases.get(version)?.[name].files);
  }
  return {
    copy(name, state) {
      return state.status === 'legacy' || (state.files && matches(state.tag, name, state.files));
    },
    stage(p, name) {
      if (!stat(p)?.isDirectory()) return false;
      const files = fs.readdirSync(p);
      if (!files.length) return true;
      if (!equal(files, [MD])) return this.copy(name, inspect(p, name, tag));
      const file = path.join(p, MD);
      if (!stat(file)?.isFile()) return false;
      const digest = { [MD]: hash(fs.readFileSync(file)) };
      return matches(tag, name, digest) || Object.values(legacy).some(v => equal(v[name], digest)) ||
        fs.readdirSync(root).some(v => TAG.test(v) && matches(v, name, digest));
    },
  };
}

const upToDate = state => ['current', 'newer'].includes(state.status);

function readiness(dir, tag) {
  const kit = inspect(path.join(dir, KIT), KIT, tag);
  const surf = inspect(path.join(dir, 'surf'), 'surf', tag);
  const existing = !upToDate(surf) && !replaceable(surf) && stat(path.join(dir, 'surf', MD))?.isFile();
  return { ready: upToDate(kit) && (upToDate(surf) || existing), existing };
}

function switchSkills(dir, tag, sources, known, result, io) {
  const staged = [];
  const current = name => inspect(path.join(dir, name), name, tag);
  const verify = (p, name) => {
    const state = inspect(p, name, tag);
    if (state.status !== 'current' || !equal(state.files, sources[name].files)) throw new Error('Verification failed at ' + p);
  };
  try {
    // A process may die before writing either the skill or its marker.
    for (const entry of fs.readdirSync(dir)) {
      const match = /^\.surf-devkit-stage-(\d+)-(surf|surf-devkit)-[a-zA-Z0-9]{6}$/.exec(entry);
      if (!match) continue;
      const p = path.join(dir, entry);
      try { process.kill(Number(match[1]), 0); continue; }
      catch (e) { if (e.code !== 'ESRCH') continue; }
      if (known.stage(p, match[2])) io.rmSync(p, { recursive: true });
      else result.backups.push(p);
    }
    for (const name of SKILLS) {
      const target = path.join(dir, name);
      const old = backup(dir, name);
      const prior = inspect(old, name, tag);
      if (prior.status !== 'missing') {
        const installed = current(name);
        if (!known.copy(name, prior)) throw new Error('Unverified backup at ' + old);
        if (installed.status === 'missing') {
          // Interrupted between renames. Restore the last working copy first.
          io.renameSync(old, target);
        } else if (known.copy(name, installed) && compareVersions(prior.tag, installed.tag) <= 0) {
          // Keep legacy evidence for a lock update that still needs to run.
          if (prior.status === 'legacy' && upToDate(installed)) continue;
          io.rmSync(old, { recursive: true });
        } else {
          throw new Error('Cannot safely remove backup at ' + old);
        }
      }
      const before = current(name);
      if (before.status !== 'missing' && !replaceable(before)) continue;
      const fresh = io.mkdtempSync(path.join(dir, `.surf-devkit-stage-${process.pid}-${name}-`));
      staged.push({ name, fresh, target, old, before });
      const { content, files } = sources[name];
      io.writeFileSync(path.join(fresh, MD), content, { flag: 'wx' });
      io.writeFileSync(path.join(fresh, MARKER), json({ kit: KIT, tag, skill: name, files }), { flag: 'wx' });
      verify(fresh, name);
    }
    for (const entry of staged) {
      const { name, fresh, target, old, before } = entry;
      if (!equal(current(name), before) || stat(old)) throw new Error('Target changed at ' + target);
      if (replaceable(before)) {
        io.renameSync(target, old);
        entry.moved = true;
        if (!equal(inspect(old, name, tag), before)) throw new Error('Backup changed at ' + old);
      }
      if (stat(target)) throw new Error('Target appeared at ' + target);
      io.renameSync(fresh, target);
      verify(target, name);
      result.changes.push({ skill: name, from: before.tag ?? 'missing', to: tag });
    }
    // Keep both backups until every replacement has passed its final check.
    for (const { name, target } of staged) verify(target, name);
    for (const { name, old, before, moved } of staged) {
      if (!moved || before.status === 'legacy') continue;
      if (!equal(inspect(old, name, tag), before)) throw new Error('Backup changed at ' + old);
      io.rmSync(old, { recursive: true });
    }
    const complete = readiness(dir, tag).ready;
    if (complete && current('surf-app').status === 'legacy') {
      const old = backup(dir, 'surf-app');
      if (stat(old)) throw new Error('Backup already exists at ' + old);
      const target = path.join(dir, 'surf-app');
      io.renameSync(target, old);
      if (inspect(old, 'surf-app', tag).status !== 'legacy') {
        if (!stat(target)) fs.renameSync(old, target);
        throw new Error('Legacy skill changed at ' + old);
      }
    }
  } finally {
    for (const { fresh, old, target, moved } of staged) {
      if (moved && stat(old) && !stat(target)) fs.renameSync(old, target);
      if (stat(fresh)) fs.rmSync(fresh, { recursive: true });
    }
  }
}

function cleanLock(env, home, root, report, io, retired) {
  const file = env.XDG_STATE_HOME ? path.join(env.XDG_STATE_HOME, 'skills/.skill-lock.json') : path.join(home, '.agents/.skill-lock.json');
  if (!stat(file)) return;
  const lock = report.lock = { file, removed: [] };
  const invalid = () => { lock.note = 'Unrecognized lock file, left unchanged'; };
  if (!stat(file).isFile() || !path.isAbsolute(file) || overlaps(physical(path.dirname(file)), root)) return invalid();
  let data;
  const original = fs.readFileSync(file);
  try { data = JSON.parse(original); } catch { return invalid(); }
  if (data?.version !== 3 || !data.skills || typeof data.skills !== 'object' || Array.isArray(data.skills)) return invalid();
  const names = ['surf', 'surf-app'].filter(name => {
    const item = data.skills[name];
    return item?.sourceType === 'local' && localRelease(item.source, root) &&
      retired.some(copy => copy.name === name && copy.tag === path.basename(item.source));
  });
  if (!names.length) return;
  const dest = file + '.' + Date.now() + '.' + randomUUID() + '.bak';
  io.writeFileSync(dest, original, { flag: 'wx', mode: 0o600 });
  lock.backup = dest;
  if (!fs.readFileSync(file).equals(original)) throw new Error('Lock changed at ' + file);
  for (const name of names) delete data.skills[name];
  atomic(file, data, io);
  lock.removed = names;
}

function targets({ dirs, refresh, home, root, tag, env, run, io }, report) {
  const file = path.join(root, 'installs.json');
  const records = new Map();
  const selected = new Set();
  const add = (p, select, expected) => {
    const real = physical(p);
    if (expected && expected !== real) throw new Error('Recorded directory moved at ' + p);
    if (overlaps(real, root)) throw new Error('Directory overlaps the release store at ' + real);
    for (const other of records.keys()) {
      if (other !== real && overlaps(real, other)) throw new Error('Overlapping skill directories: ' + real + ' and ' + other);
    }
    if (!records.has(real)) records.set(real, { path: p, real });
    if (select) selected.add(real);
    return real;
  };
  if (stat(file)) {
    if (!stat(file).isFile()) throw new Error('Invalid installs.json');
    const data = read(file);
    if (data?.version !== 1 || !Array.isArray(data.dirs)) throw new Error('Invalid installs.json');
    for (const item of data.dirs) {
      if (!item?.real || !item.path) throw new Error('Invalid directory in installs.json');
      add(item.path, refresh, item.real);
    }
  }
  for (const p of dirs) add(p, true);
  const shared = path.join(home, '.agents/skills');
  const plugins = [];
  for (const host of ['claude', 'codex']) {
    let plugin;
    try { plugin = scanPlugin(host, root, run); }
    catch (e) { plugin = { status: e.code === 'ENOENT' ? 'not on PATH' : 'could not inspect, left unchanged' }; }
    report.plugins[host] = { status: plugin.status, note: plugin.note };
    if (plugin.finish) {
      const dest = host === 'claude' ? path.join(home, '.claude/skills') : shared;
      try {
        const real = add(dest, true);
        plugins.push({ host, real, source: plugin.source });
      } catch (e) {
        report.plugins[host] = { status: 'retained', note: 'Cannot migrate to ' + dest + '. ' + e.message };
      }
    }
  }
  const scan = new Set([shared, path.join(home, '.gemini/config/skills'),
    path.join(env.DSH_HOME || path.join(home, '.dsh'), 'skills'), ...Array.from(records.values(), r => r.path)]);
  for (const p of scan) {
    let real;
    try {
      real = physical(p);
      if (!stat(real)) continue;
    } catch (e) {
      // Explicit and registered paths already passed add() above.
      report.retained.push(p + ' (skipped scan: ' + e.message + ')');
      continue;
    }
    if (selected.has(real) || overlaps(real, root)) continue;
    const found = ['surf', 'surf-app'].map(name => inspect(path.join(real, name), name, tag));
    const recovering = [...SKILLS, 'surf-app'].some(n => replaceable(inspect(backup(real, n), n, tag)));
    if (found.some(s => s.status === 'legacy') || recovering) add(p, true);
    else if (found.some(s => !['missing', 'current', 'older', 'newer'].includes(s.status))) report.retained.push(p);
  }
  for (const real of selected) {
    io.mkdirSync(real, { recursive: true });
    if (physical(records.get(real).path) !== real) throw new Error('Directory changed at ' + real);
  }
  // Commit destinations first. A refresh can then recover even a first install
  // interrupted immediately after moving the last recognizable legacy copy.
  const registry = { version: 1, dirs: [...records.values()] };
  if (selected.size && (!stat(file) || !equal(read(file), registry))) atomic(file, registry, io);
  return { selected, plugins };
}

export function install({ home, dir, dirs, refresh, env = {}, io = fs, run }) {
  const tag = path.basename(dir);
  const root = path.dirname(dir);
  const report = { tag, dirs: [], plugins: {}, retained: [], errors: [] };
  try {
    const sources = releaseSkills(dir);
    const known = knownCopies(root, tag, sources);
    const { selected, plugins } = targets({ dirs, refresh, home, root, tag, env, io, run }, report);
    const retired = [];
    for (const real of selected) {
      const item = { dir: real, skills: {}, changes: [], backups: [] };
      report.dirs.push(item);
      try { switchSkills(real, tag, sources, known, item, io); }
      catch (e) { report.errors.push(e.message); }
      for (const name of [...SKILLS, 'surf-app']) {
        const { status, tag: version } = inspect(path.join(real, name), name, tag);
        const old = backup(real, name);
        if (stat(old)) {
          item.backups.push(old);
          const prior = inspect(old, name, tag);
          const replaced = name === 'surf-app' ? status === 'missing' : upToDate({ status });
          if (prior.status === 'legacy' && replaced) {
            retired.push({ name, old, tag: prior.tag, item });
            if (name === 'surf-app') item.changes.push({ skill: name, to: 'removed' });
          }
        }
        if (name === 'surf-app' && status === 'missing') continue;
        item.skills[name] = { status, tag: version };
      }
      const { ready, existing } = readiness(real, tag);
      if (existing) item.note = 'Use your existing surf for data queries.';
      if (!ready) {
        report.errors.push('Check conflicting or missing skills in ' + real);
      }
    }
    if (!report.errors.length) {
      for (const { host, real, source } of plugins) {
        try {
          if (!readiness(real, tag).ready) throw new Error('Skills changed');
          const plugin = scanPlugin(host, root, run);
          if (plugin.source !== source) throw new Error('Source changed');
          plugin.finish();
          report.plugins[host].status = 'migrated';
        } catch { report.errors.push('Could not finish ' + host + ' migration. Rerun step 5.'); }
      }
      // Keep the original copies until the lock is committed. After a kill
      // these same bytes prove which entries a retry may remove.
      cleanLock(env, home, root, report, io, retired);
      for (const { name, old, tag: previous, item } of retired) {
        const prior = inspect(old, name, tag);
        if (prior.status !== 'legacy' || prior.tag !== previous) throw new Error('Backup changed at ' + old);
        io.rmSync(old, { recursive: true });
        item.backups = item.backups.filter(p => p !== old);
      }
    }
  } catch (e) {
    report.errors.push(e.message);
  }
  return report;
}

function print(report) {
  console.log('Surf Dev Kit', report.tag);
  for (const item of report.dirs) {
    console.log(item.dir);
    for (const [name, state] of Object.entries(item.skills)) {
      const change = item.changes.find(c => c.skill === name && c.to === state.tag);
      const line = [name, state.status, state.tag];
      if (change) line.push(change.from === 'missing' ? '(new install)' : '(was ' + change.from + ')');
      console.log(' ', line.filter(Boolean).join(' '));
    }
    for (const change of item.changes) {
      if (change.to === 'removed') console.log(' ', change.skill, '→ removed');
    }
    if (item.note) console.log(item.note);
    for (const p of item.backups) console.log('Backup kept at', p);
  }
  for (const [host, state] of Object.entries(report.plugins)) console.log(host, 'plugin', state.status, state.note || '');
  for (const p of report.retained) console.log('Left unchanged', p);
  const { lock } = report;
  if (lock?.removed.length) console.log('Skills lock', lock.file, 'removed', lock.removed.join(', '), 'backup', lock.backup);
  else if (lock?.note) console.log('Skills lock', lock.file, lock.note);
  for (const error of report.errors) console.error(error);
}

// INSTALL.md step 2 asks for Node 22.18 or newer. The auto-update path runs only
// step 5, with whatever node the agent's shell finds, so check again here.
export function supportedNode(version) {
  const [major, minor] = version.split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 18);
}

// import.meta.main is missing before Node 22.18 and 24.2. Without it, compare the
// entry script with this file, so the CLI never exits 0 having done nothing.
// Under -e or -p, argv[1] is only an argument of the evaluated code.
const EVAL_FLAG = /^(--eval|--print)(=|$)|^-[a-z]*[ep]$/;
export function isEntry(main, argv1, file, execArgv = []) {
  if (typeof main === 'boolean') return main;
  if (!argv1 || execArgv.some(flag => EVAL_FLAG.test(flag))) return false;
  try {
    return fs.realpathSync(argv1) === fs.realpathSync(file);
  } catch {
    return false;
  }
}

if (isEntry(import.meta.main, process.argv[1], fileURLToPath(import.meta.url), process.execArgv)) {
  let report;
  try {
    if (!supportedNode(process.versions.node)) {
      throw new Error('Node ' + process.versions.node + ' is older than 22.18. Install Node 22.18 or newer, then run this again.');
    }
    const { values } = parseArgs({ options: {
      dir: { type: 'string', multiple: true, default: [] }, refresh: { type: 'boolean' }, json: { type: 'boolean' },
    } });
    if (!values.refresh && !values.dir.length) throw new Error('Use --dir <absolute path> or --refresh');
    const home = os.homedir();
    const dir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
    if (path.dirname(dir) !== fs.realpathSync.native(path.join(home, '.surf-devkit'))) throw new Error('Run from a verified release folder');
    checkRelease(dir, path.basename(dir));
    report = install({ home, dir, dirs: values.dir, refresh: values.refresh, env: process.env });
  } catch (e) { report = { tag: null, dirs: [], plugins: {}, retained: [], errors: [e.message] }; }
  if (process.argv.includes('--json')) console.log(JSON.stringify(report));
  else print(report);
  if (report.errors.length) process.exitCode = 1;
}
