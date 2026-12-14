// bin/release-files.json must name exactly what ships: the git-tracked template
// files and the SDK's npm pack contents. A file added to either module without
// updating the list fails here instead of silently missing from generated apps.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { REPO_ROOT, childEnv, makeTempDir, missingModule, npmEnv } from '../scripts/lib.mjs';
import { runScaffold } from './helpers.mjs';

const lists = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'bin', 'release-files.json'), 'utf8'));
const dirs = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

test('template list equals the tracked template files (without .gitignore)', (t) => {
  const missing = missingModule('template');
  if (missing) return t.skip(missing);
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'templates/market'], { cwd: REPO_ROOT, env: childEnv(), encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .map((f) => f.slice('templates/market/'.length))
    .filter((f) => f !== '.gitignore');
  assert.deepEqual([...lists.template].sort(), tracked.sort());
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

test('templates/market/.gitignore is the .gitignore generated apps get', (t) => {
  const missing = missingModule('template') ?? missingModule('sdk');
  if (missing) return t.skip(missing);
  const tmp = makeTempDir('surf-devkit-gitignore');
  dirs.push(tmp);
  const app = path.join(tmp, 'app');
  const res = runScaffold(REPO_ROOT, [app]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(fs.readFileSync(path.join(app, '.gitignore'), 'utf8'), fs.readFileSync(path.join(REPO_ROOT, 'templates/market/.gitignore'), 'utf8'));
});
