#!/usr/bin/env node
// Update check for the Surf Dev Kit, run by the surf and surf-app skills each
// time an agent uses them:
//
//   node ~/.surf-devkit/<tag>/bin/surf-devkit-update.mjs
//
// It runs only from a release folder that INSTALL.md step 3 made
// (~/.surf-devkit/vX.Y.Z, a clean checkout of that tag of the official
// repository). With SURF_DEVKIT_AUTO_UPDATE=0 it does nothing.
//
// Online check: it asks GitHub for the latest release and runs step 3 of the
// INSTALL.md in this release folder on it, the same block a first install
// runs. After a successful check, ~/.surf-devkit/.update-check holds its time
// and the tag and tag object step 3 verified, and there is no online check for
// the next 24 hours. When GitHub answers but the release does not pass, the
// record is deleted and no kit step is printed.
//
// Without an online check (within those 24 hours, or with gh missing or
// GitHub unreachable), it offers only the release in that record, and only if
// its folder still holds that tag object. This is how a second host gets the
// update the first host's check verified.
//
// It never installs anything itself and always exits 0, so a failed check never
// stops the user's task. Everything it prints is fixed text, a vX.Y.Z tag or a
// path under ~/.surf-devkit built from one: never text from a file, GitHub or
// another program.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'asksurf-ai/surf-devkit';
const ORIGIN = `https://github.com/${REPO}.git`;
const LATEST_JQ = 'select(.draft == false and .prerelease == false and .immutable == true) | .tag_name';
const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;
const OBJECT_ID = /^[0-9a-f]{40}$/;
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
// Older Surf CLI releases cannot update themselves safely.
const FIRST_SELF_UPDATING_CLI = '1.0.12';
const CLI_RELEASE_REF = /^refs\/tags\/v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;

const say = (line) => console.log(`Surf Dev Kit update check: ${line}`);

// Runs a program; its output is only parsed or compared, never printed.
function run(command, args, options = {}) {
  const r = spawnSync(command, args, { encoding: 'utf8', timeout: 120_000, ...options });
  return { ok: !r.error && r.status === 0, out: r.stdout ?? '' };
}

const git = (dir, ...args) => {
  const r = run('git', ['-C', dir, ...args], { timeout: 30_000 });
  return r.ok ? r.out.trim() : null;
};

const compareVersions = (a, b) => {
  const [x, y] = [a, b].map((v) => v.replace(/^v/, '').split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

const realpath = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};

// Whether dir is root/<tag> exactly as step 3 leaves it, the same checks as
// step 3 makes on a folder that is already there: a git checkout whose origin
// is the official repository, HEAD at the tag, no local changes; plus a
// plugin.json that names the same version and an INSTALL.md that is a regular
// file in that folder. root is already a realpath.
function isReleaseFolder(dir, tag, root) {
  const want = path.join(root, tag);
  if (!RELEASE_TAG.test(tag) || realpath(dir) !== want) return false;
  const head = git(dir, 'rev-parse', '-q', '--verify', 'HEAD');
  if (
    git(dir, 'config', '--get', 'remote.origin.url') !== ORIGIN ||
    !head ||
    head !== git(dir, 'rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`) ||
    git(dir, 'status', '--porcelain') !== ''
  ) {
    return false;
  }
  try {
    const runbook = path.join(want, 'INSTALL.md');
    if (!fs.lstatSync(runbook).isFile() || realpath(runbook) !== runbook) return false;
    return `v${JSON.parse(fs.readFileSync(path.join(want, '.claude-plugin/plugin.json'), 'utf8')).version}` === tag;
  } catch {
    return false;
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
  const temp = `${file}.${process.pid}`;
  fs.writeFileSync(temp, `${JSON.stringify({ checkedAt: new Date().toISOString(), verified })}\n`);
  fs.renameSync(temp, file);
}

// The release in the record, if it is newer than current and its folder still
// holds the tag object step 3 verified. No network.
function recordedRelease(record, current, root) {
  const { tag, tagObject } = record.verified ?? {};
  if (typeof tag !== 'string' || typeof tagObject !== 'string' || !RELEASE_TAG.test(tag) || !OBJECT_ID.test(tagObject)) return null;
  if (compareVersions(tag, current) <= 0) return null;
  const dir = path.join(root, tag);
  return isReleaseFolder(dir, tag, root) && git(dir, 'rev-parse', '-q', '--verify', `refs/tags/${tag}`) === tagObject ? tag : null;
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

// Runs step 3 of this release's INSTALL.md on tag. Returns the tag object it
// verified, or null.
function verifyRelease(releaseDir, tag, root) {
  const runbook = fs.readFileSync(path.join(releaseDir, 'INSTALL.md'), 'utf8');
  const blocks = [...runbook.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]).filter((b) => b.includes('releases/latest'));
  if (blocks.length !== 1) return null;
  const r = run('bash', ['--norc', '--noprofile', '-c', blocks[0]], { cwd: os.homedir(), timeout: 600_000 });
  const m = r.ok && /^Surf Dev Kit (v\d+\.\d+\.\d+) verified at (.+)$/m.exec(r.out);
  const dir = path.join(root, tag);
  if (!m || m[1] !== tag || realpath(m[2]) !== dir || !isReleaseFolder(dir, tag, root)) return null;
  const tagObject = git(dir, 'rev-parse', '-q', '--verify', `refs/tags/${tag}`);
  return tagObject && OBJECT_ID.test(tagObject) ? tagObject : null;
}

// The online check. { answered: false } when GitHub was not asked or did not
// answer; otherwise the newer verified tag, if any, and the Surf CLI step.
function checkOnline(releaseDir, current, root, file) {
  if (!run('gh', ['auth', 'status', '--hostname', 'github.com'], { timeout: 30_000 }).ok) {
    say(`gh is missing or not signed in to github.com, so there is no online check and the Surf CLI is not updated. Continue with ${current}.`);
    return { answered: false };
  }
  const latest = run('gh', ['api', `repos/${REPO}/releases/latest`, '--jq', LATEST_JQ]);
  if (!latest.ok) {
    say(`failed: could not read the latest release from GitHub. Continue with ${current}.`);
    return { answered: false };
  }
  const tag = latest.out.trim();
  if (!RELEASE_TAG.test(tag)) {
    fs.rmSync(file, { force: true });
    say(`failed: the latest release is not a published, immutable vX.Y.Z release. Continue with ${current}.`);
    return { answered: true };
  }
  // Verified and recorded even when it is not newer than this folder, so that
  // a host still on an older release gets it from the record.
  const tagObject = verifyRelease(releaseDir, tag, root);
  if (!tagObject) {
    fs.rmSync(file, { force: true });
    say(`failed: ${tag} did not pass verification. Continue with ${current}.`);
    return { answered: true };
  }
  writeRecord(file, { tag, tagObject });
  const order = compareVersions(tag, current);
  const newer = order > 0 ? tag : null;
  if (order === 0) say(`Surf Dev Kit ${current} is up to date.`);
  if (order < 0) say(`the installed ${current} is newer than the latest release ${tag}. Keeping ${current}.`);
  return { answered: true, newer, cli: cliUpdate() };
}

function main() {
  if (process.env.SURF_DEVKIT_AUTO_UPDATE === '0') {
    say('off (SURF_DEVKIT_AUTO_UPDATE=0).');
    return;
  }
  const root = realpath(path.join(os.homedir(), '.surf-devkit'));
  const releaseDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const current = path.basename(releaseDir);
  if (!root || !isReleaseFolder(releaseDir, current, root)) {
    say('skipped: this copy of the kit is not a clean release folder that INSTALL.md step 3 made.');
    return;
  }
  const file = path.join(root, '.update-check');
  const record = readRecord(file);
  let newer = null;
  const steps = [];
  if (checkedRecently(record)) {
    say('no online check: the last successful one was less than 24 hours ago.');
    newer = recordedRelease(record, current, root);
  } else {
    const online = checkOnline(releaseDir, current, root, file);
    newer = online.answered ? online.newer : recordedRelease(record, current, root);
    if (online.cli?.step) steps.push(online.cli.step);
    else if (online.cli) say(online.cli.note);
  }
  if (newer) {
    const runbook = path.join(root, newer, 'INSTALL.md');
    say(`Surf Dev Kit ${newer} is verified at ${path.join(root, newer)} (installed: ${current}).`);
    steps.push(
      `Update the Surf Dev Kit from ${current} to ${newer}: read ${runbook}, the verified ${newer} release, and no other copy of INSTALL.md. Run its step 5 block for the host you are, exactly as written there, with __TAG__ replaced by ${newer}.`,
    );
  }
  if (steps.length > 0) {
    console.log('Do these steps once, in order, then continue with the task:');
    steps.forEach((step, i) => console.log(`${i + 1}. ${step}`));
  }
}

try {
  main();
} catch {
  say('failed: the check stopped on an unexpected error. Continue with the installed version.');
}
