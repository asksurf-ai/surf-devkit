#!/usr/bin/env node
// Generates apps into a temporary directory, then runs `npm ci`, each app's own
// typecheck and tests, the SDK's type check, and `npm run build` as a user would.
//
//   node scripts/check-app.mjs [--template <name>]... [--all] [--keep]
//
// Without --template or --all it checks the default template. --all checks every
// template in this checkout (each one is required when DEVKIT_REQUIRE_MODULES=1).
//
// Every template ships the same package.json and package-lock.json (from
// templates/_shared). The first app installs with `npm ci --ignore-scripts`; each
// later app whose two files are byte-identical takes over that node_modules
// instead of installing the same tree again, and still runs its own typecheck,
// tests and build.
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
import { DEFAULT_TEMPLATE, REPO_ROOT, TEMPLATE_NAMES, isMain, makeTempDir, missingModule, missingTemplate, npmEnv } from './lib.mjs';

const USAGE = 'Usage: node scripts/check-app.mjs [--template <name>]... [--all] [--keep]';

function run(cmd, args, cwd, env) {
  console.log(`$ ${cmd} ${args.join(' ')}  (in ${path.basename(cwd)})`);
  execFileSync(cmd, args, { cwd, env, stdio: 'inherit' });
}

function parseArgs(argv) {
  const opts = { templates: [], all: false, keep: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--all') opts.all = true;
    else if (arg === '--keep') opts.keep = true;
    else if (arg === '--template' && TEMPLATE_NAMES.includes(argv[i + 1]) && !opts.templates.includes(argv[i + 1])) opts.templates.push(argv[(i += 1)]);
    else throw new Error(`unexpected argument ${JSON.stringify(arg)}${arg === '--template' ? ` (templates: ${TEMPLATE_NAMES.join(', ')})` : ''}`);
  }
  if (opts.all && opts.templates.length > 0) throw new Error('use --all or --template, not both');
  return opts;
}

const sameFile = (a, b) => fs.readFileSync(a).equals(fs.readFileSync(b));

function installDeps(appDir, installed, env) {
  const reusable =
    installed && ['package.json', 'package-lock.json'].every((f) => sameFile(path.join(installed, f), path.join(appDir, f)));
  if (!reusable) {
    // No package install scripts: the lockfile is also gated on hasInstallScript.
    run('npm', ['ci', '--ignore-scripts'], appDir, env);
    return;
  }
  console.log(`reusing node_modules from ${path.basename(installed)}: same package.json and package-lock.json`);
  fs.renameSync(path.join(installed, 'node_modules'), path.join(appDir, 'node_modules'));
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`check-app: ${err.message}\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  const missing = missingModule('template') ?? missingModule('sdk');
  if (missing) {
    console.log(`SKIP app check: ${missing}`);
    return;
  }
  const requested = opts.all ? TEMPLATE_NAMES : opts.templates.length > 0 ? opts.templates : [DEFAULT_TEMPLATE];
  const templates = [];
  for (const name of requested) {
    const reason = missingTemplate(name);
    if (reason) console.log(`SKIP ${name}: ${reason}`);
    else templates.push(name);
  }

  const tmp = makeTempDir('surf-devkit-app');
  const home = path.join(tmp, 'home');
  fs.mkdirSync(home);
  const env = npmEnv({
    HOME: home,
    SURF_AUTH_MODE: 'anonymous',
    npm_config_registry: 'https://registry.npmjs.org/',
  });

  const problems = [];
  const passed = [];
  let installed = null;
  try {
    for (const name of templates) {
      const appDir = path.join(tmp, name);
      run(process.execPath, [path.join(REPO_ROOT, 'bin', 'create-surf-app.mjs'), '--template', name, appDir], tmp, env);
      const found = checkAppContract(appDir, { template: name });
      if (found.length === 0) {
        installDeps(appDir, installed, env);
        installed = appDir;
        // The template's own checks, as a user of the generated app would run them.
        const { scripts = {} } = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
        for (const script of ['typecheck', 'test']) {
          if (scripts[script]) run('npm', ['run', script], appDir, env);
        }
        if (passed.length === 0) {
          // The SDK's declarations against typical usage, with the TypeScript the
          // app's lockfile pins (no unpinned npx download). Once is enough.
          const tsc = path.join(appDir, 'node_modules', 'typescript', 'bin', 'tsc');
          run(process.execPath, [tsc, '-p', path.join(REPO_ROOT, 'packages', 'sdk', 'typecheck', 'tsconfig.json')], REPO_ROOT, env);
        }
        run('npm', ['run', 'build'], appDir, env);
        found.push(...checkClientBundles(appDir));
      }
      if (found.length > 0) {
        problems.push(...found.map((p) => `${name}: ${p}`));
        break;
      }
      passed.push(name);
    }
  } catch (err) {
    problems.push(err.message.split('\n')[0]);
  } finally {
    if (problems.length > 0) {
      console.error(`app check failed (${problems.length}):\n  ${problems.join('\n  ')}`);
      process.exitCode = 1;
    } else {
      console.log(`app check passed for ${passed.join(', ') || 'no templates'}: generated apps install with npm ci, pass their tests and build`);
    }
    if (opts.keep || problems.length > 0) console.log(`apps left in ${tmp}`);
    else fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (isMain(import.meta.url)) main();
