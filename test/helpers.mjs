// Fixtures for the scaffolder tests: a minimal kit with a fake template and SDK.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, childEnv, makeTempDir } from '../scripts/lib.mjs';

export function write(root, rel, content = '') {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

export const FIXTURE_RELEASE_FILES = {
  shared: ['package-lock.json', 'package.json'],
  templates: {
    market: ['.env.example', 'app/api/market/route.ts', 'app/page.tsx', 'bin/tool.sh'],
    starter: ['app/api/price/route.ts', 'app/page.tsx'],
  },
  sdk: ['LICENSE', 'index.js', 'package.json', 'types/index.d.ts'],
};

export function setReleaseFiles(kit, lists) {
  write(kit, 'bin/release-files.json', JSON.stringify(lists));
}

// Builds a kit tree in a temp dir: the real bin/ and LICENSE plus fixture modules.
// Stray files are named like secrets but hold nothing sensitive.
export function makeFixtureKit() {
  const kit = makeTempDir('surf-devkit-kit');
  fs.cpSync(path.join(REPO_ROOT, 'bin'), path.join(kit, 'bin'), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'LICENSE'), path.join(kit, 'LICENSE'));
  setReleaseFiles(kit, FIXTURE_RELEASE_FILES);

  const sdk = 'packages/sdk';
  write(kit, `${sdk}/package.json`, JSON.stringify({ name: '@surf-ai/sdk', version: '2.0.0', type: 'module', files: ['index.js', 'types/'] }));
  write(kit, `${sdk}/LICENSE`, 'sdk licence\n');
  write(kit, `${sdk}/index.js`, 'export function createSurfClient() {}\n');
  write(kit, `${sdk}/types/index.d.ts`, 'export declare function createSurfClient(): unknown;\n');
  // Not listed: must never reach an app.
  write(kit, `${sdk}/README.md`, 'not a runtime file\n');
  write(kit, `${sdk}/test/client.test.js`, 'not a runtime file\n');
  write(kit, `${sdk}/types/.env.local`, 'LOCAL_ONLY=1\n');
  write(kit, `${sdk}/credentials.json`, '{}\n');

  const shared = 'templates/_shared';
  write(kit, `${shared}/package.json`, JSON.stringify({ name: 'surf-app', dependencies: { '@surf-ai/sdk': 'file:./vendor/sdk' } }));
  write(kit, `${shared}/package-lock.json`, '{}\n');
  // Not listed: must never reach an app.
  write(kit, `${shared}/.env.local`, 'LOCAL_ONLY=1\n');
  write(kit, `${shared}/notes.md`, 'not listed\n');

  const tpl = 'templates/market';
  write(kit, `${tpl}/app/page.tsx`, 'export default function Page() { return null; }\n');
  write(kit, `${tpl}/app/api/market/route.ts`, 'export async function GET() {}\n');
  write(kit, `${tpl}/.env.example`, 'SURF_API_KEY=\n');
  write(kit, `${tpl}/bin/tool.sh`, '#!/bin/sh\n');
  fs.chmodSync(path.join(kit, `${tpl}/bin/tool.sh`), 0o755);
  // Not listed: present in a working checkout but must never reach an app.
  write(kit, `${tpl}/.gitignore`, 'template-only-rule\n');
  write(kit, `${tpl}/.env.local`, 'LOCAL_ONLY=1\n');
  write(kit, `${tpl}/app/.env.local`, 'LOCAL_ONLY=1\n');
  write(kit, `${tpl}/credentials.json`, '{}\n');
  write(kit, `${tpl}/deploy.key`, 'placeholder\n');
  write(kit, `${tpl}/app/cert.pem`, 'placeholder\n');
  write(kit, `${tpl}/.npmrc`, 'fund=false\n');
  write(kit, `${tpl}/next-env.d.ts`, '// generated\n');
  write(kit, `${tpl}/node_modules/dep/index.js`, '\n');
  write(kit, `${tpl}/.next/cache/x`, '\n');
  write(kit, `${tpl}/vendor/sdk/stale.js`, 'stale copy\n');
  fs.symlinkSync('../package.json', path.join(kit, `${tpl}/app/linked.json`));
  write(kit, 'templates/starter/app/page.tsx', 'export default function Starter() { return null; }\n');
  write(kit, 'templates/starter/app/api/price/route.ts', 'export async function GET() {}\n');
  write(kit, 'templates/starter/notes.md', 'not listed\n');
  fs.symlinkSync(path.join(kit, `${tpl}/app`), path.join(kit, `${tpl}/app-link`));
  return kit;
}

export function runScaffold(kit, args, { cwd, nodeArgs = [], env = {} } = {}) {
  return spawnSync(process.execPath, [...nodeArgs, path.join(kit, 'bin', 'create-surf-app.mjs'), ...args], {
    cwd: cwd ?? kit,
    env: childEnv(env),
    encoding: 'utf8',
  });
}

export function treeOf(dir) {
  const out = [];
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(child);
      else out.push(child);
    }
  };
  walk('');
  return out.sort();
}
