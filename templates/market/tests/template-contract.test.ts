import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const TEMPLATE_ROOT = path.resolve(import.meta.dirname, '..');

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === 'vendor') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

test('package.json satisfies SDK vendor contract, loopback binding, MIT license, and telemetry opt-out', () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(TEMPLATE_ROOT, 'package.json'), 'utf8'),
  ) as {
    license?: string;
    dependencies?: Record<string, string>;
    scripts?: Record<string, string>;
  };

  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.dependencies?.['@surf-ai/sdk'], 'file:./vendor/sdk');
  assert.ok(pkg.scripts?.dev?.includes('127.0.0.1'));
  assert.ok(pkg.scripts?.start?.includes('127.0.0.1'));
  assert.ok(pkg.scripts?.dev?.includes('NEXT_TELEMETRY_DISABLED=1'));
  assert.ok(pkg.scripts?.build?.includes('NEXT_TELEMETRY_DISABLED=1'));
  assert.ok(pkg.scripts?.start?.includes('NEXT_TELEMETRY_DISABLED=1'));
});

test('.gitignore ignores all .env* files, .next, and node_modules but keeps vendor/sdk committable', () => {
  const gitignore = fs.readFileSync(path.join(TEMPLATE_ROOT, '.gitignore'), 'utf8');
  const lines = gitignore.split(/\r?\n/).map((line) => line.trim());

  assert.ok(lines.includes('node_modules/'));
  assert.ok(lines.includes('.next/'));
  assert.ok(lines.includes('.env*') || (lines.includes('.env') && lines.includes('.env.*')));
  assert.ok(!lines.some((line) => line.startsWith('!.env')));
  // A fresh clone installs with npm ci only if vendor/sdk is in git.
  assert.ok(
    !lines.some((line) => /^\/?vendor(\/|$)/.test(line)),
    'vendor/ must not be ignored: the vendored SDK is committed',
  );
});

test('only server-only modules import @surf-ai/sdk and no client code references external fonts/images', () => {
  const srcFiles = walkFiles(path.join(TEMPLATE_ROOT, 'src'));

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(TEMPLATE_ROOT, file);

    if (/from\s+['"]@surf-ai\/sdk['"]|require\(\s*['"]@surf-ai\/sdk['"]\s*\)|import\(\s*['"]@surf-ai\/sdk['"]\s*\)/.test(content)) {
      assert.equal(
        rel,
        path.join('src', 'lib', 'server', 'surf-client.ts'),
        `Unexpected @surf-ai/sdk import in ${rel}`,
      );
      assert.ok(content.includes("import 'server-only'"));
    }

    if (content.startsWith("'use client'") || content.startsWith('"use client"')) {
      assert.ok(
        !content.includes('/lib/server/'),
        `Client component ${rel} must not import server modules`,
      );
    }

    // No external runtime font or image fetches
    assert.ok(!content.includes('next/font/google'), `Google font import forbidden in ${rel}`);
    assert.ok(!content.includes('fonts.googleapis.com'), `External font URL forbidden in ${rel}`);
    assert.ok(!content.includes('fonts.gstatic.com'), `External font URL forbidden in ${rel}`);

    const urls = content.match(/https?:\/\/[^\s'"`)]+/g) ?? [];
    for (const url of urls) {
      assert.ok(
        url.startsWith('http://127.0.0.1'),
        `Unexpected external URL "${url}" in ${rel}`,
      );
    }
  }
});
