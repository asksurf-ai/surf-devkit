#!/usr/bin/env node
// Called by either installed skill. Only the verified successor runs --refresh.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLI_RELEASE_REF,
  FIRST_SELF_UPDATING_CLI,
  OBJECT_ID,
  fetchLatestReleaseAnonymous,
  fetchTagObjectAnonymous,
} from './github.mjs';
import { checkRelease, compareVersions, TAG, ORIGIN, REPO } from './release.mjs';

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const ANON_BACKOFF_MS = 60 * 60 * 1000;
const MAX_NOTES = 5;
const MAX_NOTE_LENGTH = 300;
const ANONYMOUS_CLI = { note: 'gh is not signed in, so the Surf CLI was not checked.' };

function run(command, args, options = {}) {
  try {
    const out = execFileSync(command, args, {
      encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'ignore'], ...options,
    });
    return { ok: true, out };
  } catch {
    return { ok: false };
  }
}

// Offline check of gh's credential for github.com (GH_TOKEN counts). Its stdout/stderr are discarded at the
// OS level. 'none' only when gh is missing or exits saying there is no credential; a gh that hangs past the
// timeout or is killed is 'unknown', so a signed-in user is never moved to unsigned updates by a stuck gh.
function ghCredential() {
  try {
    execFileSync('gh', ['auth', 'token', '--hostname', 'github.com'], {
      timeout: 30_000,
      stdio: 'ignore',
    });
    return 'present';
  } catch (error) {
    return error?.code === 'ENOENT' || typeof error?.status === 'number' ? 'none' : 'unknown';
  }
}

function readRecord(file) {
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    return record && typeof record === 'object' ? record : {};
  } catch {
    return {};
  }
}

function recordMode(record) {
  return record?.mode === 'unsigned' ? 'unsigned' : 'signed';
}

function canUseRecord(record, signedIn) {
  return Boolean(record?.verified) && (!signedIn || recordMode(record) === 'signed');
}

function checkedRecently(record) {
  const age = Date.now() - Date.parse(record.checkedAt);
  return age >= 0 && age < CHECK_INTERVAL_MS;
}

function inAnonymousBackoff(record) {
  const age = Date.now() - Date.parse(record.anonymousRefusedAt);
  return age >= 0 && age < ANON_BACKOFF_MS;
}

function writeRecord(file, data) {
  const temp = `${file}.${randomUUID()}`;
  fs.writeFileSync(temp, `${JSON.stringify(data)}\n`, { flag: 'wx' });
  fs.renameSync(temp, file);
}

function recordAnonymousRefusal(file, record) {
  const next = {
    ...(record.checkedAt ? { checkedAt: record.checkedAt } : {}),
    ...(record.mode ? { mode: record.mode } : {}),
    ...(record.verified ? { verified: record.verified } : {}),
    anonymousRefusedAt: new Date().toISOString(),
  };
  try {
    writeRecord(file, next);
  } catch {
    // Best-effort backoff: do not fail the update check if the cache is unwritable.
  }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function homePrefixes(home) {
  const candidates = [home];
  try {
    candidates.push(fs.realpathSync.native(home));
  } catch {
    // Use the raw home path if realpath is unavailable.
  }
  const unique = new Set();
  for (const dir of candidates) {
    if (typeof dir !== 'string' || !dir) continue;
    const trimmed = dir.replace(/[/\\]+$/, '');
    if (trimmed) unique.add(trimmed);
  }
  return [...unique].sort((a, b) => b.length - a.length);
}

function truncateNote(text, max = MAX_NOTE_LENGTH) {
  if (text.length <= max) return text;
  let out = '';
  for (const ch of text) {
    if (out.length + ch.length > max - 1) break;
    out += ch;
  }
  return out + '…';
}

export function collectNotes(report, home = os.homedir()) {
  const raw = [
    ...(Array.isArray(report?.notes) ? report.notes : []),
    ...(Array.isArray(report?.dirs) ? report.dirs.map((item) => item?.note) : []),
    ...Object.values(report?.plugins ?? {})
      .filter((plugin) => ['retained', 'pending'].includes(plugin?.status))
      .map((plugin) => plugin.note),
  ];
  const patterns = homePrefixes(home).map(
    // Only a path inside HOME, or HOME ending the note, is unambiguous: "/Users/amy Work" is a sibling folder.
    (prefix) => new RegExp('(^|\\s)' + escapeRegExp(prefix) + '(?=[/\\\\]|$)', 'g'),
  );
  const seen = new Set();
  const out = [];
  for (const entry of raw) {
    if (typeof entry !== 'string' || !entry) continue;
    let text = entry;
    for (const pattern of patterns) text = text.replace(pattern, '$1~');
    text = truncateNote(text);
    if (seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length === MAX_NOTES) break;
  }
  return out;
}

// The surf that PATH resolves to, found without running it: the first PATH
// entry holding an executable regular file named surf, or a symlink to one.
function surfOnPath() {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const file = path.resolve(dir, 'surf');
    try {
      if (!fs.statSync(file).isFile()) continue;
      fs.accessSync(file, fs.constants.X_OK);
      return file;
    } catch {
      // Not there or not executable: look further.
    }
  }
  return null;
}

// Whether file is a Surf CLI build of FIRST_SELF_UPDATING_CLI or newer: gh
// must verify a build attestation for its bytes from the surf-cli release
// workflow, and every attestation must name the same vX.Y.Z tag. gh only
// reads the file; it is never run.
function isAttestedCli(file) {
  const r = run(
    'gh',
    ['attestation', 'verify', file, '--repo', 'asksurf-ai/surf-cli', '--signer-workflow', 'asksurf-ai/surf-cli/.github/workflows/release.yml', '--deny-self-hosted-runners', '--format', 'json'],
    { timeout: 60_000 },
  );
  if (!r.ok) return false;
  let refs;
  try {
    refs = JSON.parse(r.out).map((a) => a.verificationResult.signature.certificate.sourceRepositoryRef);
  } catch {
    return false;
  }
  if (typeof refs[0] !== 'string' || refs.some((ref) => ref !== refs[0])) return false;
  const m = CLI_RELEASE_REF.exec(refs[0]);
  return Boolean(m) && compareVersions(m[1], FIRST_SELF_UPDATING_CLI) >= 0;
}

// The `surf install` step, or why there is none. Only called when gh is signed in.
function cliUpdate() {
  const surf = surfOnPath();
  if (!surf) return { note: 'surf is not on PATH, so the Surf CLI is not updated.' };
  if (!isAttestedCli(surf)) {
    return { note: `the surf on PATH is not a verified Surf CLI build of ${FIRST_SELF_UPDATING_CLI} or newer, so it was not run or updated.` };
  }
  // surf install checks the build attestation only when gh is signed in, and
  // otherwise warns "build provenance not verified" and installs anyway.
  return {
    step:
      'Update the Surf CLI: run `gh auth status --hostname github.com`; if it fails, skip this step. Otherwise run `surf install` with no arguments. It installs the latest release only if it is newer, after checking its checksums and build attestation. Report the result by its exit status: 0 means the CLI is updated or already current, anything else means the update failed. If it printed "build provenance not verified", also tell the user the build attestation was not checked, and do not do the steps after this one. If it says it added ~/.local/bin to a shell startup file, tell the user which file.',
  };
}

function verifyCheckout(root, tag, tagObject) {
  const dir = path.join(root, tag);
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })) {
    const stage = fs.mkdtempSync(path.join(root, '.new-'));
    try {
      const clone = path.join(stage, 'kit');
      if (!run('git', ['clone', '--quiet', '--depth', '1', '--branch', tag, ORIGIN, clone], { timeout: 600_000 }).ok) throw new Error();
      checkRelease(clone, tag, tagObject);
      fs.renameSync(clone, dir);
    } finally {
      fs.rmSync(stage, { recursive: true, force: true });
    }
  }
  checkRelease(dir, tag, tagObject);
  return { tag, tagObject };
}

function refresh(root, current, verified) {
  const { tag, tagObject } = verified ?? {};
  if (typeof tag !== 'string' || !TAG.test(tag) || typeof tagObject !== 'string' || !OBJECT_ID.test(tagObject)) throw new Error();
  const order = compareVersions(tag, current);
  if (order <= 0) return { status: order ? 'kept-newer' : 'current' };
  const dir = path.join(root, tag);
  checkRelease(dir, tag, tagObject);
  const script = path.join(dir, 'bin/install-skills.mjs');
  if (fs.realpathSync.native(script) !== script || !fs.lstatSync(script).isFile()) throw new Error();
  const r = run(process.execPath, [script, '--refresh', '--json'], { cwd: os.homedir(), timeout: 600_000 });
  if (!r.ok) return { status: 'refresh-failed', tag };
  const report = JSON.parse(r.out);
  if (report.tag !== tag || report.errors.length) throw new Error();
  const changed = report.dirs.some(item => item.changes.length);
  const skipped = report.notes?.length || report.dirs.some(item => item.note || item.backups.length) ||
    Object.values(report.plugins).some(p => ['pending', 'retained'].includes(p.status));
  const notes = collectNotes(report);
  return {
    status: skipped ? 'partial' : changed ? 'updated' : 'unchanged',
    tag,
    ...(notes.length ? { notes } : {}),
  };
}

function main() {
  if (process.env.SURF_DEVKIT_AUTO_UPDATE === '0') return { status: 'off' };
  const root = fs.realpathSync.native(path.join(os.homedir(), '.surf-devkit'));
  const dir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const current = path.basename(dir);
  if (path.dirname(dir) !== root) throw new Error();
  checkRelease(dir, current);
  const file = path.join(root, '.update-check');
  const record = readRecord(file);
  // A fresh signed record (including v0.2.x records without a mode field) is valid in either mode.
  if (record.verified && recordMode(record) === 'signed' && checkedRecently(record)) {
    return { current, cached: true, ...refresh(root, current, record.verified) };
  }
  const credential = ghCredential();
  const signedIn = credential !== 'none';
  if (!signedIn && record.verified && checkedRecently(record)) {
    return { current, cached: true, ...refresh(root, current, record.verified) };
  }
  const offlineResult = () => ({
    current,
    offline: true,
    ...(canUseRecord(record, signedIn) ? refresh(root, current, record.verified) : { status: 'offline' }),
    ...(!signedIn ? { cli: ANONYMOUS_CLI } : {}),
  });
  const failVerification = () => {
    fs.rmSync(file, { force: true });
    return { current, status: 'verification-failed', ...(!signedIn ? { cli: ANONYMOUS_CLI } : {}) };
  };

  // Whether the user is signed in is unknown: act as signed (no unsigned record, no curl) and stay offline.
  if (credential === 'unknown') return offlineResult();
  if (!signedIn && inAnonymousBackoff(record)) return offlineResult();

  let releaseData;
  if (signedIn) {
    if (!run('gh', ['auth', 'status', '--hostname', 'github.com'], { timeout: 30_000 }).ok) {
      return offlineResult();
    }
    const latest = run('gh', ['api', `repos/${REPO}/releases/latest`]);
    if (!latest.ok) return offlineResult();
    try { releaseData = JSON.parse(latest.out); } catch { return failVerification(); }
  } else {
    const latest = fetchLatestReleaseAnonymous(REPO);
    if (!latest.ok) {
      if (latest.kind === 'refused') recordAnonymousRefusal(file, record);
      if (latest.kind === 'invalid-json') return failVerification();
      return offlineResult();
    }
    releaseData = latest.data;
  }

  let verified;
  try {
    const { draft, prerelease, immutable, tag_name: tag } = releaseData ?? {};
    if (draft !== false || prerelease !== false || immutable !== true || typeof tag !== 'string' || !TAG.test(tag)) throw new Error();
    let tagObject;
    if (signedIn) {
      const result = run('gh', ['release', 'verify', tag, '--repo', REPO, '--format', 'json', '-q',
        '.verificationResult.statement.subject[0].digest.sha1']);
      tagObject = result.out?.trim();
      if (!result.ok || !OBJECT_ID.test(tagObject)) throw new Error();
    } else {
      const ref = fetchTagObjectAnonymous(tag, REPO);
      if (!ref.ok) {
        if (ref.kind === 'refused') recordAnonymousRefusal(file, record);
        if (['network', 'refused', 'http'].includes(ref.kind)) return offlineResult();
        throw new Error();
      }
      tagObject = ref.tagObject;
    }
    verified = verifyCheckout(root, tag, tagObject);
  } catch {
    return failVerification();
  }
  writeRecord(file, { checkedAt: new Date().toISOString(), mode: signedIn ? 'signed' : 'unsigned', verified });
  const cli = signedIn ? cliUpdate() : ANONYMOUS_CLI;
  return { current, ...refresh(root, current, verified), cli };
}

const EVAL_FLAG = /^(--eval|--print)(=|$)|^-[a-z]*[ep]$/;
function isEntry(mainFlag, argv1, file, execArgv = []) {
  if (typeof mainFlag === 'boolean') return mainFlag;
  if (!argv1 || execArgv.some((flag) => EVAL_FLAG.test(flag))) return false;
  try {
    return fs.realpathSync(argv1) === fs.realpathSync(file);
  } catch {
    return false;
  }
}

if (isEntry(import.meta.main, process.argv[1], fileURLToPath(import.meta.url), process.execArgv)) {
  try {
    console.log(JSON.stringify(main()));
  } catch {
    console.log(JSON.stringify({ status: 'check-failed' }));
  }
}
