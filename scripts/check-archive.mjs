#!/usr/bin/env node
// The downloadable archive path, end to end:
//   git archive <rev> → unpack → bin/create-surf-app.mjs → git commit the app →
//   git clone it → npm ci --ignore-scripts → npm run build in the clone.
// Proves the archive carries a working scaffolder, SDK and lockfile, and that a
// generated app commits vendor/sdk and package-lock.json but no env files.
// Every template is generated, checked against the app contract and committed
// this way; only the default one is installed and built (all templates share
// package.json and the lockfile, and scripts/check-app.mjs --all builds each).
//
//   node scripts/check-archive.mjs [rev=HEAD] [--no-install]
//
// Archives committed content only: commit first. Needs the public npm registry
// unless --no-install. Heavy: run it on its own.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { checkAppContract } from './app-contract.mjs';
import { DEFAULT_TEMPLATE, REPO_ROOT, TEMPLATE_NAMES, childEnv, isMain, makeTempDir, missingTemplate, npmEnv } from './lib.mjs';

const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=check', '-c', 'user.email=check@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    env: childEnv(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });

// Generates one template's app from the unpacked kit and commits it as a user would.
function generateAndCommit(kit, name, app) {
  const problems = [];
  execFileSync(process.execPath, [path.join(kit, 'bin', 'create-surf-app.mjs'), '--template', name, app], { cwd: path.dirname(app), env: childEnv(), stdio: 'inherit' });
  problems.push(...checkAppContract(app, { template: name }));
  fs.writeFileSync(path.join(app, '.env.local'), 'SURF_AUTH_MODE=anonymous\n');
  git(app, 'init', '-q');
  git(app, 'add', '-A');
  git(app, 'commit', '-q', '-m', 'Generated app');
  const tracked = git(app, 'ls-files').split('\n').filter(Boolean);
  for (const required of ['package.json', 'package-lock.json', '.gitignore', 'vendor/sdk/package.json', 'vendor/sdk/LICENSE']) {
    if (!tracked.includes(required)) problems.push(`generated app does not commit ${required}`);
  }
  for (const f of tracked) {
    if (/(^|\/)\.env/.test(f) || /(^|\/)(node_modules|\.next)\//.test(f)) problems.push(`generated app commits ${f}`);
  }
  console.log(`${name}: generated app commits ${tracked.length} files; .env.local stays untracked`);
  return problems.map((p) => `${name}: ${p}`);
}

function main() {
  const args = process.argv.slice(2);
  const rev = args.find((a) => !a.startsWith('--')) ?? 'HEAD';
  const install = !args.includes('--no-install');
  const tmp = makeTempDir('surf-devkit-archive');
  const problems = [];
  let ok = false;
  try {
    const tarball = path.join(tmp, 'kit.tar');
    git(REPO_ROOT, 'archive', '--format=tar', `--output=${tarball}`, rev);
    const kit = path.join(tmp, 'kit');
    fs.mkdirSync(kit);
    execFileSync('tar', ['-xf', tarball, '-C', kit], { env: childEnv() });

    for (const name of TEMPLATE_NAMES) {
      const reason = missingTemplate(name, kit);
      if (reason) console.log(`SKIP ${name}: ${reason}`);
      else problems.push(...generateAndCommit(kit, name, path.join(tmp, name)));
    }
    const app = path.join(tmp, DEFAULT_TEMPLATE);
    if (!fs.existsSync(app)) problems.push(`the default template ${DEFAULT_TEMPLATE} is not in the archive`);

    if (install && problems.length === 0) {
      const clone = path.join(tmp, 'clone');
      git(tmp, 'clone', '-q', app, clone);
      const env = npmEnv({
        HOME: path.join(tmp, 'home'),
        SURF_AUTH_MODE: 'anonymous',
        npm_config_registry: 'https://registry.npmjs.org/',
      });
      fs.mkdirSync(env.HOME);
      for (const cmd of [['ci', '--ignore-scripts'], ['run', 'build']]) {
        console.log(`$ npm ${cmd.join(' ')}  (in the clone)`);
        execFileSync('npm', cmd, { cwd: clone, env, stdio: 'inherit' });
      }
    }
    ok = problems.length === 0;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (!ok) {
    console.error(`archive check failed (${problems.length}):\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
  } else {
    console.log(`archive check passed for ${rev}${install ? `: a clone of the generated ${DEFAULT_TEMPLATE} app installs and builds` : ''}`);
  }
}

if (isMain(import.meta.url)) main();
