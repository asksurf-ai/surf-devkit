// The app contract (scripts/app-contract.mjs) on fixtures, then on the real
// template, and the real npm tarball producing the same app as the checkout.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { checkAppContract } from '../scripts/app-contract.mjs';
import { REPO_ROOT, makeTempDir, missingModule, packAndUnpack } from '../scripts/lib.mjs';
import { runScaffold, treeOf, write } from './helpers.mjs';

const dirs = [];
const tempDir = (prefix) => {
  const d = makeTempDir(prefix);
  dirs.push(d);
  return d;
};
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const ROUTE = `import { createSurfClient } from '@surf-ai/sdk';
export const runtime = 'nodejs';
export async function GET() {
  const client = createSurfClient();
  return Response.json(await client.marketPrice({ symbol: 'BTC', days: 30 }));
}
`;

function goodApp() {
  const app = tempDir('surf-devkit-contract');
  write(app, 'package.json', JSON.stringify({
    name: 'app',
    scripts: { dev: 'next dev -H 127.0.0.1 -p 3000', build: 'next build', start: 'next start --hostname 127.0.0.1' },
    dependencies: { '@surf-ai/sdk': 'file:./vendor/sdk', next: '^16.0.0', react: '^19.2.0', 'react-dom': '^19.2.0', 'server-only': '^0.0.1' },
  }));
  write(app, 'package-lock.json', JSON.stringify({
    packages: {
      'node_modules/@surf-ai/sdk': { resolved: 'vendor/sdk', link: true },
      'vendor/sdk': { name: '@surf-ai/sdk', version: '2.0.0' },
    },
  }));
  write(app, 'vendor/sdk/package.json', JSON.stringify({ name: '@surf-ai/sdk', version: '2.0.0' }));
  write(app, 'vendor/sdk/LICENSE', 'MIT');
  write(app, '.gitignore', '.env\n.env.*\n!.env.example\n');
  write(app, '.env.example', 'SURF_API_KEY=\n');
  write(app, 'app/api/market/route.ts', ROUTE);
  write(app, 'lib/surf.ts', "import 'server-only';\nimport { createSurfClient } from '@surf-ai/sdk';\nexport const client = createSurfClient();\n");
  write(app, 'app/page.tsx', "'use client';\nexport default function Page() { return null; }\n");
  return app;
}

describe('app contract', () => {
  test('accepts a conforming app', () => {
    assert.deepEqual(checkAppContract(goodApp()), []);
  });

  const editJson = (app, rel, fn) => {
    const file = path.join(app, rel);
    fs.writeFileSync(file, JSON.stringify(fn(JSON.parse(fs.readFileSync(file, 'utf8')))));
  };
  const mutations = {
    'dev server listening on all interfaces': (a) => editJson(a, 'package.json', (p) => ({ ...p, scripts: { ...p.scripts, dev: 'next dev -H 0.0.0.0' } })),
    'dev server on another port': (a) => editJson(a, 'package.json', (p) => ({ ...p, scripts: { ...p.scripts, dev: 'next dev -H 127.0.0.1 -p 8080' } })),
    'Next.js 15': (a) => editJson(a, 'package.json', (p) => ({ ...p, dependencies: { ...p.dependencies, next: '15.5.0' } })),
    'hosted database client': (a) => editJson(a, 'package.json', (p) => ({ ...p, dependencies: { ...p.dependencies, 'drizzle-orm': '^1.0.0' } })),
    'LLM client': (a) => editJson(a, 'package.json', (p) => ({ ...p, dependencies: { ...p.dependencies, openai: '^6.0.0' } })),
    'git dependency': (a) => editJson(a, 'package.json', (p) => ({ ...p, dependencies: { ...p.dependencies, ui: 'github:someone/ui' } })),
    'SDK from the registry instead of vendor/sdk': (a) => editJson(a, 'package.json', (p) => ({ ...p, dependencies: { ...p.dependencies, '@surf-ai/sdk': '^2.0.0' } })),
    'lockfile not linking vendor/sdk': (a) => editJson(a, 'package-lock.json', () => ({ packages: {} })),
    'lockfile SDK version out of date': (a) => editJson(a, 'package-lock.json', (l) => ({ packages: { ...l.packages, 'vendor/sdk': { version: '1.0.5' } } })),
    'client component importing the SDK': (a) => write(a, 'app/page.tsx', "'use client';\nimport { createSurfClient } from '@surf-ai/sdk';\n"),
    'server module without server-only': (a) => write(a, 'lib/surf.ts', "import { createSurfClient } from '@surf-ai/sdk';\n"),
    'key exposed via NEXT_PUBLIC_': (a) => write(a, 'app/key.ts', 'export const k = process.env.NEXT_PUBLIC_SURF_API_KEY;\n'),
    'edge runtime route': (a) => write(a, 'app/api/market/route.ts', ROUTE.replace("'nodejs'", "'edge'")),
    'no market route': (a) => fs.rmSync(path.join(a, 'app/api'), { recursive: true }),
    'key value in .env.example': (a) => write(a, '.env.example', 'SURF_API_KEY=abc\n'),
    '.gitignore without .env.*': (a) => write(a, '.gitignore', 'node_modules/\n'),
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    test(`rejects: ${name}`, () => {
      const app = goodApp();
      mutate(app);
      assert.notDeepEqual(checkAppContract(app), []);
    });
  }
});

describe('real template', () => {
  const missing = () => missingModule('template') ?? missingModule('sdk');

  test('a generated app meets the contract', (t) => {
    if (missing()) return t.skip(missing());
    const app = path.join(tempDir('surf-devkit-real'), 'app');
    const res = runScaffold(REPO_ROOT, [app]);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(checkAppContract(app), []);
  });

  test('the npm tarball generates the same app as the checkout', (t) => {
    if (missing()) return t.skip(missing());
    const tmp = tempDir('surf-devkit-tarball');
    const fromCheckout = path.join(tmp, 'from-checkout');
    const fromTarball = path.join(tmp, 'from-tarball');
    assert.equal(runScaffold(REPO_ROOT, [fromCheckout]).status, 0);
    const { root } = packAndUnpack(REPO_ROOT, tmp);
    const res = runScaffold(root, [fromTarball]);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(treeOf(fromTarball), treeOf(fromCheckout));
    for (const rel of treeOf(fromCheckout)) {
      assert.ok(fs.readFileSync(path.join(fromTarball, rel)).equals(fs.readFileSync(path.join(fromCheckout, rel))), rel);
    }
  });
});
