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

function pathKey(p) {
  const resolved = path.resolve(p);
  return process.platform === 'linux' ? resolved : resolved.normalize().toLowerCase();
}

function overlaps(a, b) {
  a = pathKey(a);
  b = pathKey(b);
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
  if (data?.kit !== KIT || data.skill !== name || typeof data.tag !== 'string' || !TAG.test(data.tag) ||
      typeof data.files?.[MD] !== 'string' || !/^[0-9a-f]{64}$/.test(data.files[MD])) {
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
  const usable = upToDate(surf) || existing;
  const modified = kit.status === 'modified' && stat(path.join(dir, KIT, MD))?.isFile();
  return { ready: upToDate(kit) && usable, modified: modified && usable, existing };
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

// A missing registry alongside an invalid one means we may have been killed
// between the quarantine rename and the atomic replacement. Repeat the scan.
function loadRegistry(file, io, notes) {
  const entry = stat(file);
  if (!entry) {
    const recover = fs.readdirSync(path.dirname(file)).some(p => /^installs\.json\.invalid-\d{8}T\d{6}Z$/.test(p));
    if (recover) notes.push('Resuming recovery of ' + file);
    return { recover };
  }
  if (entry.isFile()) {
    const bytes = fs.readFileSync(file);
    let data;
    try { data = JSON.parse(bytes); } catch { /* Preserve the malformed file below. */ }
    if (data?.version === 1 && Array.isArray(data.dirs)) return { data };
  }
  let time = Date.now(), dest;
  do {
    dest = file + '.invalid-' + new Date(time).toISOString().replace(/[-:]|\.\d{3}/g, '');
    time += 1000;
  } while (stat(dest));
  io.renameSync(file, dest);
  notes.push('Saved invalid registry at ' + dest + '. Rebuilding from installed skills.');
  return { recover: true };
}

// INSTALL.md step 5. Only the three legacy locations are scanned on normal runs.
const agentFolders = ['.claude', '.agents', '.gemini/config', '.codebuddy', '.trae', '.trae-cn',
  '.qoder', '.qoder-cn', '.qwen', '.iflow', '.lingma', '.minimax', '.workbuddy', '.gemini',
  '.copilot', '.codeium/windsurf', '.config/opencode', '.openclaw'];

function targets({ dirs, refresh, home, root, tag, env, run, io }, report) {
  const file = path.join(root, 'installs.json');
  const records = new Map();
  const selected = new Set();
  const skipped = new Set();
  const moved = new Set();
  const missing = new Map();
  const add = (p, select, real = physical(p)) => {
    if (overlaps(real, root)) throw new Error('Directory overlaps the release store at ' + real);
    for (const other of records.keys()) {
      if (other !== real && overlaps(real, other)) throw new Error('Overlapping skill directories: ' + real + ' and ' + other);
    }
    if (!records.has(real)) records.set(real, { path: path.resolve(p), real });
    if (select) selected.add(real);
    return real;
  };

  // Validate every explicit request before touching the registry. Keep the
  // original order and spelling of existing entries, including skipped ones.
  for (const p of dirs) add(p, true);
  const explicit = [...records.keys()];
  const requestedPaths = new Set(dirs.map(pathKey));
  const requestedReals = new Set(explicit.map(pathKey));
  const { data, recover } = loadRegistry(file, io, report.notes);
  const saved = [];
  const registered = new Set();
  for (const [index, item] of (data?.dirs ?? []).entries()) {
    const p = item?.path;
    try {
      if (typeof p !== 'string' || !p) throw new Error('Missing path or real in installs.json');
      const real = physical(p);
      const key = pathKey(real);
      const hasReal = typeof item.real === 'string' && path.isAbsolute(item.real);
      if (!hasReal || key !== pathKey(item.real)) {
        if (requestedPaths.has(pathKey(p)) || requestedReals.has(key)) {
          report.notes.push('Re-registered ' + p + ' at ' + real);
          continue;
        }
        if (!hasReal) throw new Error('Missing path or real in installs.json');
        moved.add(key);
        throw new Error('Recorded directory moved. Rerun step 5 to register its new location.');
      }
      if (overlaps(real, root)) throw new Error('Directory overlaps the release store');
      if (explicit.some(other => other !== real && overlaps(real, other))) {
        report.notes.push('Removed overlapping record for ' + p + '. Left its skills in place.');
        continue;
      }
      if (!stat(real) && !selected.has(real)) {
        missing.set(key, p);
        continue;
      }
      if (registered.has(real)) continue;
      add(p, refresh, real);
      registered.add(real);
      saved.push(item);
    } catch (e) {
      if (typeof p === 'string' && path.isAbsolute(p)) skipped.add(pathKey(p));
      saved.push(item);
      const label = typeof p === 'string' && p ? p : 'installs.json dirs[' + index + ']';
      const note = 'Skipped ' + label + '. ' + e.message;
      report.notes.push(note);
      report.dirs.push({ dir: label, skills: {}, changes: [], backups: [], note });
    }
  }
  // A valid registration clears both a spelling conflict and a moved
  // destination: another record may be a link to a folder registered here.
  // Passive discovery must still respect moved destinations reached through
  // any other alias.
  for (const [real, record] of records) {
    skipped.delete(pathKey(record.path));
    moved.delete(pathKey(real));
  }
  const passiveTarget = p => {
    if (skipped.has(pathKey(p))) return;
    const real = physical(p);
    if (!moved.has(pathKey(real))) return real;
  };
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
        const real = passiveTarget(dest);
        if (!real) throw new Error('Skipped recorded directory');
        add(dest, true, real);
        plugins.push({ host, real, source: plugin.source });
      } catch (e) {
        report.plugins[host] = { status: 'retained', note: 'Cannot migrate to ' + dest + '. ' + e.message };
      }
    }
  }
  const legacyScan = new Set([shared, path.join(home, '.gemini/config/skills'),
    path.join(env.DSH_HOME || path.join(home, '.dsh'), 'skills'), ...Array.from(records.values(), r => r.path)]);
  const scan = new Set(legacyScan);
  if (recover) {
    for (const folder of agentFolders) scan.add(path.join(home, folder, 'skills'));
  }
  // Lock entries describe whatever folder the shared path is now. Name it
  // here, apart from passive discovery: cleanup deletes the retired copies
  // that prove those entries, so it must never skip the lock for a selected
  // shared folder that discovery chose not to enroll.
  let sharedReal;
  // If the shared path cannot resolve, nothing selected is that folder; the
  // scan below reports the same failure.
  try { sharedReal = physical(shared); } catch { /* no lock cleanup */ }
  for (const p of scan) {
    try {
      const real = passiveTarget(p);
      if (!real) continue;
      if (selected.has(real) || overlaps(real, root) || !stat(real)) continue;
      if (recover && inspect(path.join(real, KIT), KIT, tag).tag) {
        add(p, true, real);
        continue;
      }
      if (!legacyScan.has(p)) continue;
      const found = ['surf', 'surf-app'].map(name => inspect(path.join(real, name), name, tag));
      const recovering = [...SKILLS, 'surf-app'].some(n => replaceable(inspect(backup(real, n), n, tag)));
      if (found.some(s => s.status === 'legacy') || recovering) add(p, true, real);
      else if (found.some(s => !['missing', 'current', 'older', 'newer'].includes(s.status))) report.retained.push(p);
    } catch (e) {
      if (['EIO', 'EACCES', 'EPERM'].includes(e.code)) report.errors.push(e.message);
      else report.retained.push(p + ' (skipped scan: ' + e.message + ')');
    }
  }
  for (const real of selected) {
    const record = records.get(real);
    try {
      if (!registered.has(real) || explicit.includes(real)) io.mkdirSync(real, { recursive: true });
      if (!stat(real)?.isDirectory() || physical(record.path) !== real) throw new Error('Directory changed at ' + real);
      if (!registered.has(real)) saved.push(record);
      // A pending plugin may have just recreated a missing destination.
      missing.delete(pathKey(real));
    } catch (e) {
      selected.delete(real);
      report.errors.push(e.message);
    }
  }
  for (const p of missing.values()) {
    report.notes.push('Removed missing directory ' + p + '. Rerun step 5 to reinstall.');
  }
  // Commit destinations first. A refresh can then recover even a first install
  // interrupted immediately after moving the last recognizable legacy copy.
  const registry = { version: 1, dirs: saved };
  if ((recover || data || selected.size) && !equal(data, registry)) atomic(file, registry, io);
  return { selected, plugins, sharedReal };
}

export function install({ home, dir, dirs, refresh, env = {}, io = fs, run }) {
  const tag = path.basename(dir);
  const root = path.dirname(dir);
  const report = { tag, dirs: [], plugins: {}, retained: [], notes: [], errors: [] };
  try {
    const sources = releaseSkills(dir);
    const known = knownCopies(root, tag, sources);
    const { selected, plugins, sharedReal } = targets({ dirs, refresh, home, root, tag, env, io, run }, report);
    const ready = new Set();
    const cleanup = new Map();
    for (const real of selected) {
      const item = { dir: real, skills: {}, changes: [], backups: [] };
      report.dirs.push(item);
      const retired = [];
      const errorsBefore = report.errors.length;
      try {
        const edited = inspect(path.join(real, KIT), KIT, tag).status === 'modified';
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
        const state = readiness(real, tag);
        if (state.existing) item.note = 'Use your existing surf for data queries.';
        if (edited && state.modified) {
          const note = 'Kept your edited surf-devkit at ' + item.skills[KIT].tag + '. Restore the original files to resume updates.';
          item.note = item.note ? item.note + ' ' + note : note;
        } else if (!state.ready) {
          throw new Error('Check conflicting or missing skills in ' + real);
        }
        if (report.errors.length === errorsBefore) {
          if (state.ready) ready.add(real);
          cleanup.set(real, retired);
        }
      } catch (e) { report.errors.push(e.message); }
    }
    for (const { host, real, source } of plugins) {
      if (!ready.has(real)) continue;
      try {
        if (!readiness(real, tag).ready) throw new Error('Skills changed');
        const plugin = scanPlugin(host, root, run);
        if (plugin.source !== source) throw new Error('Source changed');
        plugin.finish();
        report.plugins[host].status = 'migrated';
      } catch {
        cleanup.delete(real);
        report.errors.push('Could not finish ' + host + ' migration. Rerun step 5.');
      }
    }
    for (const [real, retired] of cleanup) {
      try {
        // Only shared copies prove ownership of lock entries. Keep them
        // until the lock is committed so an interrupted run can retry.
        if (real === sharedReal) cleanLock(env, home, root, report, io, retired);
        for (const { name, old, tag: previous, item } of retired) {
          const prior = inspect(old, name, tag);
          if (prior.status !== 'legacy' || prior.tag !== previous) throw new Error('Backup changed at ' + old);
          io.rmSync(old, { recursive: true });
          item.backups = item.backups.filter(p => p !== old);
        }
      } catch (e) { report.errors.push(e.message); }
    }
  } catch (e) {
    report.errors.push(e.message);
  }
  return report;
}

function print(report) {
  console.log('Surf Dev Kit', report.tag);
  const dirNotes = new Set(report.dirs.map(item => item.note).filter(Boolean));
  for (const note of report.notes) {
    if (!dirNotes.has(note)) console.log(note);
  }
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
    if (item.note) console.log(Object.keys(item.skills).length ? item.note : '  ' + item.note);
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
  } catch (e) { report = { tag: null, dirs: [], plugins: {}, retained: [], notes: [], errors: [e.message] }; }
  if (process.argv.includes('--json')) console.log(JSON.stringify(report));
  else print(report);
  if (report.errors.length) process.exitCode = 1;
}
