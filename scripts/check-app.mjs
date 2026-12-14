#!/usr/bin/env node
// Generates an app into a temporary directory, then runs `npm ci`, the app's
// own typecheck and tests, the SDK's type check, and `npm run build` exactly as
// a user would.
//
//   node scripts/check-app.mjs [--keep]
//
// Needs the public npm registry; never calls the Surf API. Child processes get a
// minimal environment (no SURF_API_KEY or other credentials, see childEnv),
// SURF_AUTH_MODE=anonymous and a throwaway HOME, so no saved CLI key is used.
// This is not a sandbox: run it where no production credentials are on disk.
// Heavy: run it on its own (one build at a time).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { checkAppContract, checkClientBundles } from './app-contract.mjs';
import { REPO_ROOT, isMain, makeTempDir, missingModule, npmEnv } from './lib.mjs';

function run(cmd, args, cwd, env) {
  console.log(`$ ${cmd} ${args.join(' ')}  (in ${path.basename(cwd)})`);
  execFileSync(cmd, args, { cwd, env, stdio: 'inherit' });
}

function main() {
  const missing = missingModule('template') ?? missingModule('sdk');
  if (missing) {
    console.log(`SKIP app check: ${missing}`);
    return;
  }
  const keep = process.argv.includes('--keep');
  const tmp = makeTempDir('surf-devkit-app');
  const home = path.join(tmp, 'home');
  fs.mkdirSync(home);
  const appDir = path.join(tmp, 'my-app');
  const env = npmEnv({
    HOME: home,
    SURF_AUTH_MODE: 'anonymous',
    npm_config_registry: 'https://registry.npmjs.org/',
  });

  let ok = false;
  try {
    run(process.execPath, [path.join(REPO_ROOT, 'bin', 'create-surf-app.mjs'), appDir], tmp, env);
    const problems = checkAppContract(appDir);
    if (problems.length === 0) {
      // No package install scripts: the lockfile is also gated on hasInstallScript.
      run('npm', ['ci', '--ignore-scripts'], appDir, env);
      // The template's own checks, as a user of the generated app would run them.
      const { scripts = {} } = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
      for (const script of ['typecheck', 'test']) {
        if (scripts[script]) run('npm', ['run', script], appDir, env);
      }
      // The SDK's declarations against typical usage, with the TypeScript the
      // app's lockfile pins (no unpinned npx download).
      const tsc = path.join(appDir, 'node_modules', 'typescript', 'bin', 'tsc');
      run(process.execPath, [tsc, '-p', path.join(REPO_ROOT, 'packages', 'sdk', 'typecheck', 'tsconfig.json')], REPO_ROOT, env);
      run('npm', ['run', 'build'], appDir, env);
      problems.push(...checkClientBundles(appDir));
    }
    if (problems.length > 0) {
      console.error(`app check failed (${problems.length}):\n  ${problems.join('\n  ')}`);
      process.exitCode = 1;
    } else {
      ok = true;
      console.log('app check passed: generated app installs with npm ci and builds');
    }
  } finally {
    if (keep || !ok) console.log(`app left at ${appDir}`);
    else fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (isMain(import.meta.url)) main();
