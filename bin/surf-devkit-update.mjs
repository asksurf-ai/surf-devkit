#!/usr/bin/env node
// Update check for the Surf Dev Kit, run by the surf and surf-app skills each
// time an agent uses them:
//
//   node ~/.surf-devkit/<tag>/bin/surf-devkit-update.mjs
//
// It runs only from a release folder that INSTALL.md made (~/.surf-devkit/vX.Y.Z)
// and goes to the network at most once a day (~/.surf-devkit/.update-check
// holds the time and result of the last check, nothing else). With
// SURF_DEVKIT_AUTO_UPDATE=0 it does nothing.
//
// When a newer release is published, it verifies it into its own release folder
// by running step 3 of the INSTALL.md in this release folder, the same block a
// first install runs, and prints the steps for the agent: run that new folder's
// INSTALL.md step 5 for its host, and `surf install` for the Surf CLI. It never
// installs anything itself and always exits 0, so a failed check never stops the
// user's task.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'asksurf-ai/surf-devkit';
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

// The release this script belongs to, if it runs from a folder INSTALL.md made.
function releaseOf(dir, root) {
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return null;
    }
  };
  const tag = path.basename(dir);
  if (!RELEASE_TAG.test(tag) || real(path.dirname(dir)) === null || real(path.dirname(dir)) !== real(root)) return null;
  try {
    const { version } = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin/plugin.json'), 'utf8'));
    return `v${version}` === tag ? tag : null;
  } catch {
    return null;
  }
}

function lastCheck(file) {
  try {
    const { checkedAt, result } = JSON.parse(fs.readFileSync(file, 'utf8'));
    const time = Date.parse(checkedAt);
    return Number.isFinite(time) ? { time, checkedAt, result } : null;
  } catch {
    return null;
  }
}

function recordCheck(file, result) {
  const temp = `${file}.${process.pid}`;
  fs.writeFileSync(temp, `${JSON.stringify({ checkedAt: new Date().toISOString(), result })}\n`);
  fs.renameSync(temp, file);
}

// The `surf install` step, or why there is none. Only called when gh is signed in,
// so surf install also checks the build attestation of what it downloads.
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
    return {
      step:
        'Update the Surf CLI: run `surf install` with no arguments. It installs the latest release only if it is newer, after checking its checksums and build attestation. If it says it added ~/.local/bin to a shell startup file, tell the user which file.',
    };
  }
  return { note: 'the version of surf on PATH cannot be read, so the Surf CLI is not updated.' };
}

// Runs step 3 of this release's INSTALL.md: it verifies the latest release into
// ~/.surf-devkit/<tag>, or checks the folder that is already there.
function verifyRelease(releaseDir, tag, root) {
  const runbook = fs.readFileSync(path.join(releaseDir, 'INSTALL.md'), 'utf8');
  const blocks = [...runbook.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]).filter((b) => b.includes('releases/latest'));
  if (blocks.length !== 1) return { error: `${releaseDir}/INSTALL.md has no single step 3 block` };
  const r = run('bash', ['--norc', '--noprofile', '-c', blocks[0]], { cwd: os.homedir(), timeout: 600_000 });
  if (!r.ok) return { error: r.error || 'step 3 failed' };
  const m = /^Surf Dev Kit (v\d+\.\d+\.\d+) verified at (.+)$/m.exec(r.out);
  const dir = path.join(root, tag);
  if (!m || m[1] !== tag || m[2] !== dir) return { error: `step 3 verified ${m ? m[1] : 'nothing'} instead of ${tag}` };
  return { dir };
}

function main() {
  if (process.env.SURF_DEVKIT_AUTO_UPDATE === '0') {
    say('off (SURF_DEVKIT_AUTO_UPDATE=0).');
    return;
  }
  const root = path.join(os.homedir(), '.surf-devkit');
  const releaseDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const current = releaseOf(releaseDir, root);
  if (!current) {
    say(`skipped: ${releaseDir} is not a release folder that INSTALL.md made.`);
    return;
  }
  const stamp = path.join(root, '.update-check');
  const last = lastCheck(stamp);
  const age = last && Date.now() - last.time;
  if (last && age >= 0 && age < CHECK_INTERVAL_MS) {
    say(`skipped: checked at ${last.checkedAt} (${last.result}); it checks at most once a day.`);
    return;
  }
  if (!run('gh', ['auth', 'status', '--hostname', 'github.com'], { timeout: 30_000 }).ok) {
    say(`skipped: gh is missing or not signed in to github.com, so neither the kit nor the Surf CLI is updated. Continue with ${current}.`);
    return;
  }
  const latest = run('gh', ['api', `repos/${REPO}/releases/latest`, '--jq', LATEST_JQ]);
  if (!latest.ok) {
    say(`failed: could not read the latest release (${latest.error}). Continue with ${current}.`);
    return;
  }
  const tag = latest.out.trim();
  if (!RELEASE_TAG.test(tag)) {
    say(`failed: the latest release is not a published, immutable vX.Y.Z release. Continue with ${current}.`);
    return;
  }

  const steps = [];
  if (compareVersions(tag, current) > 0) {
    const verified = verifyRelease(releaseDir, tag, root);
    if (verified.error) {
      say(`failed: ${tag} did not pass verification (${verified.error}). Continue with ${current}.`);
      return;
    }
    recordCheck(stamp, `${tag} verified`);
    say(`Surf Dev Kit ${tag} is available (installed: ${current}) and verified at ${verified.dir}.`);
    steps.push(
      `Update the Surf Dev Kit from ${current} to ${tag}: read ${path.join(verified.dir, 'INSTALL.md')}, the verified ${tag} release, and no other copy of INSTALL.md. Run its step 5 block for the host you are, exactly as written there, with __TAG__ replaced by ${tag}.`,
    );
  } else {
    recordCheck(stamp, `${current} is up to date`);
    say(`Surf Dev Kit ${current} is up to date.`);
  }
  const cli = cliUpdate();
  if (cli.step) steps.unshift(cli.step);
  else say(cli.note);
  if (steps.length > 0) {
    console.log('Do these steps once, in order, then continue with the task:');
    steps.forEach((step, i) => console.log(`${i + 1}. ${step}`));
  }
}

try {
  main();
} catch (error) {
  say(`failed: ${error.message}. Continue with the installed version.`);
}
