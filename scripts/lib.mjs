// Helpers shared by the repository checks. Node.js built-ins only.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Parts of the kit built in separate branches. Until they land, checks that need
// them are skipped; CI sets DEVKIT_REQUIRE_MODULES=1 so a missing module fails.
export const MODULES = {
  sdk: 'packages/sdk/package.json',
  template: 'templates/_shared/package.json',
  claudeMarketplace: '.claude-plugin/marketplace.json',
  codexMarketplace: '.agents/plugins/marketplace.json',
  skills: 'skills',
};

export const requireModules = process.env.DEVKIT_REQUIRE_MODULES === '1';

export function hasModule(name, root = REPO_ROOT) {
  return fs.existsSync(path.join(root, MODULES[name]));
}

// Returns null when the module is present; otherwise a skip reason, or throws
// when DEVKIT_REQUIRE_MODULES=1.
export function missingModule(name, root = REPO_ROOT) {
  if (hasModule(name, root)) return null;
  const reason = `${MODULES[name]} is not in this checkout yet`;
  if (requireModules) throw new Error(`${reason} (DEVKIT_REQUIRE_MODULES=1)`);
  return reason;
}

// Templates bin/create-surf-app.mjs offers, in its --help order. The scaffolder
// keeps its own list with descriptions; test/scaffold.test.mjs checks they agree.
export const TEMPLATE_NAMES = ['starter', 'market', 'screener', 'portfolio', 'research', 'social'];
export const DEFAULT_TEMPLATE = 'market';

export function readReleaseLists(root = REPO_ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, 'bin', 'release-files.json'), 'utf8'));
}

// Like missingModule, for one template: present once bin/release-files.json lists
// it and templates/<name> exists.
export function missingTemplate(name, root = REPO_ROOT) {
  const templates = readReleaseLists(root).templates ?? {};
  if (Object.hasOwn(templates, name) && fs.existsSync(path.join(root, 'templates', name))) return null;
  const reason = `template ${name} is not in this checkout yet`;
  if (requireModules) throw new Error(`${reason} (DEVKIT_REQUIRE_MODULES=1)`);
  return reason;
}

export function isMain(importMetaUrl) {
  return process.argv[1] && importMetaUrl === pathToFileURL(fs.realpathSync(process.argv[1])).href;
}

export function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `${prefix}-`));
}

// Child processes get a minimal environment, never a copy of process.env: cloud,
// GitHub and API credentials in the caller's environment are not passed on.
// This does not isolate files: children can still read what the user can.
// NODE_OPTIONS stays so a caller's memory cap (e.g. a build lock) applies.
const BASE_ENV = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'TMP', 'TEMP', 'TZ', 'TERM', 'LANG', 'LC_ALL', 'LC_CTYPE', 'CI',
  'NODE_OPTIONS', 'SystemRoot', 'ComSpec', 'PATHEXT', 'WINDIR', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
];

export function childEnv(extra = {}) {
  const env = {};
  for (const name of BASE_ENV) if (process.env[name] !== undefined) env[name] = process.env[name];
  return { ...env, ...extra };
}

// npm with audit, funding and update notices off, preferring cached packages
// (the lockfile's integrity hashes still verify every tarball). The cache is the
// user's normal npm cache, fixed here so a throwaway HOME does not empty it;
// set npm_config_cache to use another one.
export function npmEnv(extra = {}) {
  return childEnv({
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_update_notifier: 'false',
    npm_config_prefer_offline: process.env.npm_config_prefer_offline ?? 'true',
    npm_config_cache: process.env.npm_config_cache ?? path.join(os.homedir(), '.npm'),
    NEXT_TELEMETRY_DISABLED: '1',
    ...extra,
  });
}

// Runs `npm pack` for the package in dir and unpacks it. Returns the directory
// holding the unpacked files (the tarball's "package/" folder).
export function packAndUnpack(dir, destParent) {
  const out = execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', destParent], {
    cwd: dir,
    env: npmEnv(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const [{ filename }] = JSON.parse(out);
  const tarball = path.join(destParent, path.basename(filename));
  const unpackDir = path.join(destParent, `${path.basename(filename, '.tgz')}-unpacked`);
  fs.mkdirSync(unpackDir);
  execFileSync('tar', ['-xzf', tarball, '-C', unpackDir], { env: childEnv(), stdio: 'inherit' });
  return { tarball, root: path.join(unpackDir, 'package') };
}

// Every regular file under root, as sorted relative paths with forward slashes.
export function listFiles(root) {
  const files = [];
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(child);
      else files.push(child);
    }
  };
  walk('');
  return files.sort();
}

export function gitTrackedFiles(root = REPO_ROOT) {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: root, env: childEnv(), encoding: 'utf8' });
  return out.split('\0').filter(Boolean).filter((f) => fs.existsSync(path.join(root, f)));
}
