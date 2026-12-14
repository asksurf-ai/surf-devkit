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
// Each run, without the network, it looks for a newer release folder that
// passes the same checks, for example one that another host's agent already
// verified; when there is one, it prints the step that points this host at it.
// At most once a day (~/.surf-devkit/.update-check holds the time of the last
// check, nothing else) it also asks GitHub for the latest release, verifies a
// newer one into its own release folder by running step 3 of the INSTALL.md in
// this release folder, the same block a first install runs, and asks for
// `surf install` to update the Surf CLI.
//
// It never installs anything itself and always exits 0, so a failed check never
// stops the user's task. Everything it prints is fixed text, a vX.Y.Z tag or a
// path under ~/.surf-devkit built from one.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'asksurf-ai/surf-devkit';
const ORIGIN = `https://github.com/${REPO}.git`;
const LATEST_JQ = 'select(.draft == false and .prerelease == false and .immutable == true) | .tag_name';
const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
// Older Surf CLI releases cannot update themselves safely.
const FIRST_SELF_UPDATING_CLI = '1.0.12';

const say = (line) => console.log(`Surf Dev Kit update check: ${line}`);

function run(command, args, options = {}) {
  const r = spawnSync(command, args, { encoding: 'utf8', timeout: 120_000, ...options });
  const firstError = (r.error?.message ?? r.stderr ?? '').trim().split('\n')[0];
  return { ok: !r.error && r.status === 0, out: r.stdout ?? '', error: firstError };
}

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
// is the official repository, HEAD at the tag, no local changes; and a
// plugin.json that names the same version. root is already a realpath.
function isReleaseFolder(dir, tag, root) {
  if (!RELEASE_TAG.test(tag) || realpath(dir) !== path.join(root, tag)) return false;
  const git = (...args) => {
    const r = run('git', ['-C', dir, ...args], { timeout: 30_000 });
    return r.ok ? r.out.trim() : null;
  };
  const head = git('rev-parse', '-q', '--verify', 'HEAD');
  if (
    git('config', '--get', 'remote.origin.url') !== ORIGIN ||
    !head ||
    head !== git('rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`) ||
    git('status', '--porcelain') !== ''
  ) {
    return false;
  }
  try {
    return `v${JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin/plugin.json'), 'utf8')).version}` === tag;
  } catch {
    return false;
  }
}

// The newest release folder under root that is newer than current and passes
// isReleaseFolder, or null. No network.
function newestLocalRelease(root, current) {
  return (
    fs
      .readdirSync(root)
      .filter((name) => RELEASE_TAG.test(name) && compareVersions(name, current) > 0)
      .sort((a, b) => compareVersions(b, a))
      .find((tag) => isReleaseFolder(path.join(root, tag), tag, root)) ?? null
  );
}

function checkedRecently(file) {
  try {
    const age = Date.now() - Date.parse(JSON.parse(fs.readFileSync(file, 'utf8')).checkedAt);
    return age >= 0 && age < CHECK_INTERVAL_MS;
  } catch {
    return false;
  }
}

function recordCheck(file) {
  const temp = `${file}.${process.pid}`;
  fs.writeFileSync(temp, `${JSON.stringify({ checkedAt: new Date().toISOString() })}\n`);
  fs.renameSync(temp, file);
}

// The `surf install` step, or why there is none. Only called when gh is signed in.
function cliUpdate() {
  const env = { ...process.env, SURF_TELEMETRY_DISABLED: '1' };
  for (const arg of ['--version', 'version']) {
    const r = run('surf', [arg], { env, timeout: 30_000 });
    if (/ENOENT/.test(r.error)) return { note: 'surf is not on PATH, so the Surf CLI is not updated.' };
    const m = r.ok && /^surf(?: version)? v?(\d+\.\d+\.\d+)$/.exec(r.out.trim());
    if (!m) continue;
    if (compareVersions(m[1], FIRST_SELF_UPDATING_CLI) < 0) {
      return { note: `surf ${m[1]} is older than ${FIRST_SELF_UPDATING_CLI} and cannot update itself safely, so it is not updated.` };
    }
    // surf install checks the build attestation only when gh is signed in, and
    // otherwise warns "build provenance not verified" and installs anyway.
    return {
      step:
        'Update the Surf CLI: run `gh auth status --hostname github.com`; if it fails, skip this step. Otherwise run `surf install` with no arguments. It installs the latest release only if it is newer, after checking its checksums and build attestation. If it prints "build provenance not verified", do not do the steps after this one, and tell the user that the Surf CLI was updated with only its checksums checked. If it says it added ~/.local/bin to a shell startup file, tell the user which file.',
    };
  }
  return { note: 'the version of surf on PATH cannot be read, so the Surf CLI is not updated.' };
}

// Runs step 3 of this release's INSTALL.md: it verifies the latest release into
// root/<tag>, or checks the folder that is already there.
function verifyRelease(releaseDir, tag, root) {
  const runbook = fs.readFileSync(path.join(releaseDir, 'INSTALL.md'), 'utf8');
  const blocks = [...runbook.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]).filter((b) => b.includes('releases/latest'));
  if (blocks.length !== 1) return 'INSTALL.md has no single step 3 block';
  const r = run('bash', ['--norc', '--noprofile', '-c', blocks[0]], { cwd: os.homedir(), timeout: 600_000 });
  if (!r.ok) return r.error || 'step 3 failed';
  const m = /^Surf Dev Kit (v\d+\.\d+\.\d+) verified at (.+)$/m.exec(r.out);
  if (!m || m[1] !== tag || realpath(m[2]) !== path.join(root, tag)) return `step 3 did not verify ${tag}`;
  if (!isReleaseFolder(path.join(root, tag), tag, root)) return `the ${tag} folder is not a clean checkout of that tag`;
  return null;
}

// The once-a-day check against GitHub. Returns a newer verified tag, if any,
// and the Surf CLI step, if any; says what it found.
function checkOnline(releaseDir, current, root, stamp) {
  if (!run('gh', ['auth', 'status', '--hostname', 'github.com'], { timeout: 30_000 }).ok) {
    say(`gh is missing or not signed in to github.com, so neither the kit nor the Surf CLI is checked online. Continue with ${current}.`);
    return {};
  }
  const latest = run('gh', ['api', `repos/${REPO}/releases/latest`, '--jq', LATEST_JQ]);
  if (!latest.ok) {
    say(`failed: could not read the latest release (${latest.error}). Continue with ${current}.`);
    return {};
  }
  const tag = latest.out.trim();
  if (!RELEASE_TAG.test(tag)) {
    say(`failed: the latest release is not a published, immutable vX.Y.Z release. Continue with ${current}.`);
    return {};
  }
  if (compareVersions(tag, current) <= 0) {
    recordCheck(stamp);
    say(`Surf Dev Kit ${current} is up to date.`);
    return { cli: cliUpdate() };
  }
  const error = verifyRelease(releaseDir, tag, root);
  if (error) {
    say(`failed: ${tag} did not pass verification (${error}). Continue with ${current}.`);
    return {};
  }
  recordCheck(stamp);
  return { tag, cli: cliUpdate() };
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
  const stamp = path.join(root, '.update-check');
  let newer = newestLocalRelease(root, current);
  const steps = [];
  if (checkedRecently(stamp)) {
    say('the online check already ran in the last 24 hours; it runs at most once a day.');
  } else {
    const online = checkOnline(releaseDir, current, root, stamp);
    if (online.tag && (!newer || compareVersions(online.tag, newer) > 0)) newer = online.tag;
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
} catch (error) {
  say(`failed: ${error.message.split('\n')[0]}. Continue with the installed version.`);
}
