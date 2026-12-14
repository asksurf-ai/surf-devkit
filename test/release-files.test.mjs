// bin/release-files.json must name exactly what ships: the git-tracked files of
// templates/_shared and of each template, and the SDK's npm pack contents. A file
// added to a module without updating the list fails here instead of silently
// missing from generated apps. scripts/release-files.mjs rewrites the list.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { buildReleaseLists } from '../scripts/release-files.mjs';
import { REPO_ROOT, TEMPLATE_NAMES, childEnv, makeTempDir, missingModule, missingTemplate, npmEnv } from '../scripts/lib.mjs';
import { runScaffold } from './helpers.mjs';

const lists = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'bin', 'release-files.json'), 'utf8'));
const dirs = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function trackedUnder(prefix) {
  return execFileSync('git', ['ls-files', '-z', '--', prefix], { cwd: REPO_ROOT, env: childEnv(), encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .map((f) => f.slice(prefix.length + 1));
}

test('shared list equals the tracked files in templates/_shared', () => {
  assert.deepEqual([...lists.shared].sort(), trackedUnder('templates/_shared').sort());
});

for (const name of TEMPLATE_NAMES) {
  test(`template ${name}: list equals its tracked files (without .gitignore)`, (t) => {
    const missing = missingTemplate(name);
    if (missing) return t.skip(missing);
    const tracked = trackedUnder(`templates/${name}`).filter((f) => f !== '.gitignore');
    assert.deepEqual([...lists.templates[name]].sort(), tracked.sort());
  });
}

test('templates/ holds only _shared and allowed templates, and the list names no others', () => {
  const trackedDirs = new Set(trackedUnder('templates').map((f) => f.split('/')[0]));
  trackedDirs.delete('_shared');
  for (const dir of trackedDirs) assert.ok(TEMPLATE_NAMES.includes(dir), `templates/${dir} is not an allowed template`);
  for (const key of Object.keys(lists.templates)) assert.ok(TEMPLATE_NAMES.includes(key), `bin/release-files.json lists unknown template ${key}`);
});

test('SDK list equals the files npm pack puts in the SDK package', (t) => {
  const missing = missingModule('sdk');
  if (missing) return t.skip(missing);
  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: path.join(REPO_ROOT, 'packages', 'sdk'),
    env: npmEnv(),
    encoding: 'utf8',
  });
  const packed = JSON.parse(out)[0].files.map((f) => f.path);
  assert.deepEqual([...lists.sdk].sort(), packed.sort());
});

test('bin/release-files.json is exactly what scripts/release-files.mjs writes', () => {
  const written = `${JSON.stringify(buildReleaseLists(), null, 2)}\n`;
  assert.equal(fs.readFileSync(path.join(REPO_ROOT, 'bin', 'release-files.json'), 'utf8'), written);
});

for (const name of TEMPLATE_NAMES) {
  test(`template ${name}: its own .gitignore, if any, is the .gitignore generated apps get`, (t) => {
    const missing = missingTemplate(name) ?? missingModule('sdk');
    if (missing) return t.skip(missing);
    const own = path.join(REPO_ROOT, 'templates', name, '.gitignore');
    if (!fs.existsSync(own)) return t.skip(`templates/${name} has no .gitignore`);
    const tmp = makeTempDir('surf-devkit-gitignore');
    dirs.push(tmp);
    const app = path.join(tmp, 'app');
    const res = runScaffold(REPO_ROOT, ['--template', name, app]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(fs.readFileSync(path.join(app, '.gitignore'), 'utf8'), fs.readFileSync(own, 'utf8'));
  });
}
