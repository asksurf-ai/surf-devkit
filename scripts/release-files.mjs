#!/usr/bin/env node
// Builds bin/release-files.json from what git tracks and npm packs:
//   shared     git ls-files templates/_shared
//   templates  git ls-files templates/<name>, for each name in TEMPLATE_NAMES (without .gitignore)
//   sdk        npm pack --dry-run in packages/sdk
//
//   node scripts/release-files.mjs           exit 1 and show the difference if the file is out of date
//   node scripts/release-files.mjs --write   rewrite bin/release-files.json
//
// Only the allowed template directories are listed. A tracked directory under
// templates/ that is not _shared or an allowed template, or a secret-like file
// name, stops the script instead of being skipped or shipped.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, TEMPLATE_NAMES, childEnv, isMain, npmEnv } from './lib.mjs';

const RELEASE_FILES = path.join(REPO_ROOT, 'bin', 'release-files.json');
const SECRET_NAME = /(^|\/)(\.env(?!\.example$)[^/]*|\.npmrc|credentials[^/]*\.json|[^/]+\.(pem|key|p12|pfx))$/;

function tracked(prefix) {
  return execFileSync('git', ['ls-files', '-z', '--', prefix], { cwd: REPO_ROOT, env: childEnv(), encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
}

export function buildReleaseLists() {
  const byDir = new Map();
  for (const file of tracked('templates')) {
    const [, dir, ...rest] = file.split('/');
    if (rest.length === 0) throw new Error(`${file}: files directly under templates/ are not allowed`);
    if (dir !== '_shared' && !TEMPLATE_NAMES.includes(dir)) {
      throw new Error(`templates/${dir} is not an allowed template (add it to TEMPLATE_NAMES and bin/create-surf-app.mjs first)`);
    }
    const rel = rest.join('/');
    if (SECRET_NAME.test(rel)) throw new Error(`${file}: refusing to list a secret-like file`);
    if (rel === '.gitignore') continue;
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(rel);
  }
  const templates = {};
  for (const name of TEMPLATE_NAMES) if (byDir.has(name)) templates[name] = byDir.get(name).sort();

  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: path.join(REPO_ROOT, 'packages', 'sdk'),
    env: npmEnv(),
    encoding: 'utf8',
  });
  const sdk = JSON.parse(out)[0].files.map((f) => f.path).sort();
  return { shared: (byDir.get('_shared') ?? []).sort(), templates, sdk };
}

function main(argv) {
  const unknown = argv.find((a) => a !== '--write');
  if (unknown) {
    console.error(`release-files: unknown argument ${unknown}\nUsage: node scripts/release-files.mjs [--write]`);
    return 2;
  }
  const text = `${JSON.stringify(buildReleaseLists(), null, 2)}\n`;
  if (argv.includes('--write')) {
    fs.writeFileSync(RELEASE_FILES, text);
    console.log('wrote bin/release-files.json');
    return 0;
  }
  if (fs.readFileSync(RELEASE_FILES, 'utf8') === text) {
    console.log('bin/release-files.json is up to date');
    return 0;
  }
  console.error('bin/release-files.json is out of date; expected:\n' + text + 'Run: node scripts/release-files.mjs --write');
  return 1;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
