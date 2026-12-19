#!/usr/bin/env node
// Called by either installed skill. Only the verified successor runs --refresh.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { checkRelease, compareVersions, TAG, ORIGIN, REPO } from './release.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OBJECT_ID = /^[0-9a-f]{40}$/;
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
// Older Surf CLI releases cannot update themselves safely.
const FIRST_SELF_UPDATING_CLI = '1.0.12';
const CLI_RELEASE_REF = /^refs\/tags\/v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;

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

function readRecord(file) {
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    return record && typeof record === 'object' ? record : {};
  } catch {
    return {};
  }
}

function checkedRecently(record) {
  const age = Date.now() - Date.parse(record.checkedAt);
  return age >= 0 && age < CHECK_INTERVAL_MS;
}

function writeRecord(file, verified) {
  const temp = `${file}.${randomUUID()}`;
  fs.writeFileSync(temp, `${JSON.stringify({ checkedAt: new Date().toISOString(), verified })}\n`, { flag: 'wx' });
  fs.renameSync(temp, file);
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

function verify(root, tag) {
  const result = run('gh', ['release', 'verify', tag, '--repo', REPO, '--format', 'json', '-q',
    '.verificationResult.statement.subject[0].digest.sha1']);
  const tagObject = result.out?.trim();
  if (!result.ok || !OBJECT_ID.test(tagObject)) throw new Error();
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
  return { status: skipped ? 'partial' : changed ? 'updated' : 'unchanged', tag };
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
  if (checkedRecently(record)) return { current, cached: true, ...refresh(root, current, record.verified) };
  const signedIn = run('gh', ['auth', 'status', '--hostname', 'github.com'], { timeout: 30_000 }).ok;
  const latest = signedIn && run('gh', ['api', `repos/${REPO}/releases/latest`]);
  if (!latest.ok) {
    return { current, offline: true, ...(record.verified ? refresh(root, current, record.verified) : { status: 'offline' }) };
  }
  let verified;
  try {
    const { draft, prerelease, immutable, tag_name: tag } = JSON.parse(latest.out);
    if (draft !== false || prerelease !== false || immutable !== true || typeof tag !== 'string' || !TAG.test(tag)) throw new Error();
    verified = verify(root, tag);
  } catch {
    fs.rmSync(file, { force: true });
    return { current, status: 'verification-failed' };
  }
  writeRecord(file, verified);
  return { current, ...refresh(root, current, verified), cli: cliUpdate() };
}

try {
  console.log(JSON.stringify(main()));
} catch {
  console.log(JSON.stringify({ status: 'check-failed' }));
}
