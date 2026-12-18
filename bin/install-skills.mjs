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

function switchSkills(dir, tag, sources, result, io) {
  const staged = [];
  const current = name => inspect(path.join(dir, name), name, tag);
  const verify = (p, name) => {
    const state = inspect(p, name, tag);
    if (state.status !== 'current' || !equal(state.files, sources[name].files)) throw new Error('Verification failed at ' + p);
  };
  try {
    // Only collect complete, verified staging copies from a terminated process.
    for (const entry of fs.readdirSync(dir)) {
      const match = /^\.surf-devkit-stage-(\d+)-(surf|surf-devkit)-[a-zA-Z0-9]{6}$/.exec(entry);
      if (!match) continue;
      const p = path.join(dir, entry);
      try { process.kill(Number(match[1]), 0); continue; }
      catch (e) { if (e.code !== 'ESRCH') continue; }
      const state = inspect(p, match[2], tag);
      if (state.status === 'current' && equal(state.files, sources[match[2]].files)) io.rmSync(p, { recursive: true });
      else result.backups.push(p);
    }
    for (const name of SKILLS) {
      const target = path.join(dir, name);
      const old = backup(dir, name);
      const prior = inspect(old, name, tag);
      // Restore a known backup after a kill between renames. Never replace
      // something that appeared in the empty slot.
      if (replaceable(prior) && !stat(target)) io.renameSync(old, target);
      const before = current(name);
      if (before.status !== 'missing' && !replaceable(before)) continue;
      if (stat(old)) throw new Error('Backup already exists at ' + old);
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
    for (const name of SKILLS) {
      const old = backup(dir, name);
      if (!stat(old) || current(name).status !== 'current') continue;
      verify(path.join(dir, name), name);
      if (replaceable(inspect(old, name, tag))) io.rmSync(old, { recursive: true });
    }
    const complete = SKILLS.every(name => current(name).status === 'current');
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
    const app = backup(dir, 'surf-app');
    if (complete && inspect(app, 'surf-app', tag).status === 'legacy') {
      io.rmSync(app, { recursive: true });
      result.changes.push({ skill: 'surf-app', to: 'removed' });
    }
  } finally {
    for (const { fresh, old, target, moved } of staged) {
      if (moved && stat(old) && !stat(target)) fs.renameSync(old, target);
      if (stat(fresh)) fs.rmSync(fresh, { recursive: true });
    }
  }
}

function cleanLock(env, home, root, report, io) {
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
    return item?.sourceType === 'local' && localRelease(item.source, root);
  });
  if (!names.length) return;
  const dest = file + '.' + Date.now() + '.bak';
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
      const real = add(host === 'claude' ? path.join(home, '.claude/skills') : shared, true);
      plugins.push({ host, real, source: plugin.source });
    }
  }
  const scan = new Set([shared, path.join(home, '.gemini/config/skills'),
    path.join(env.DSH_HOME || path.join(home, '.dsh'), 'skills'), ...Array.from(records.values(), r => r.path)]);
  for (const p of scan) {
    if (!stat(p)) continue;
    const real = physical(p);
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
    const { selected, plugins } = targets({ dirs, refresh, home, root, tag, env, io, run }, report);
    for (const real of selected) {
      const item = { dir: real, skills: {}, changes: [], backups: [] };
      report.dirs.push(item);
      try { switchSkills(real, tag, sources, item, io); }
      catch (e) { report.errors.push(e.message); }
      for (const name of [...SKILLS, 'surf-app']) {
        const { status, tag: version } = inspect(path.join(real, name), name, tag);
        item.skills[name] = { status, tag: version };
        if (stat(backup(real, name))) item.backups.push(backup(real, name));
      }
      if (item.skills.surf.status !== 'current' && stat(path.join(real, 'surf/SKILL.md'))?.isFile()) {
        item.note = 'Use your existing surf for data queries.';
      }
      if (!['current', 'newer'].includes(item.skills[KIT].status) ||
          (!['current', 'newer'].includes(item.skills.surf.status) && !item.note)) {
        report.errors.push('Check conflicting or missing skills in ' + real);
      }
    }
    if (!report.errors.length) {
      for (const { host, real, source } of plugins) {
        if (!SKILLS.every(n => inspect(path.join(real, n), n, tag).status === 'current')) continue;
        try {
          const plugin = scanPlugin(host, root, run);
          if (plugin.source !== source) throw new Error('Source changed');
          plugin.finish();
          report.plugins[host].status = 'migrated';
        } catch { report.errors.push('Could not finish ' + host + ' migration. Rerun step 5.'); }
      }
      cleanLock(env, home, root, report, io);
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
    for (const [name, state] of Object.entries(item.skills)) console.log(' ', name, state.status, state.tag || '');
    for (const change of item.changes) console.log(' ', change.skill, change.from || '', '→', change.to);
    if (item.note) console.log(item.note);
    for (const p of item.backups) console.log('Backup kept at', p);
  }
  for (const [host, state] of Object.entries(report.plugins)) console.log(host, 'plugin', state.status, state.note || '');
  for (const p of report.retained) console.log('Unmanaged or edited skills left in', p);
  if (report.lock) console.log('Skills lock', report.lock);
  for (const error of report.errors) console.error(error);
}

if (import.meta.main) {
  let report;
  try {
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
