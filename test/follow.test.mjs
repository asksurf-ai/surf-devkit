import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { makeTempDir, REPO_ROOT } from '../scripts/lib.mjs';

const workflow = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/follow-surf-skills.yml'), 'utf8');
const [prepare, merge] = [...workflow.matchAll(/run: \|\n((?:          .*\n)+)/g)].map(m => m[1].replace(/^          /gm, ''));
const sha = 'abcdef123456'.padEnd(40, '0');
const branch = 'automation/surf-' + sha.slice(0, 12);

function sandbox(t) {
  const cwd = makeTempDir('follow');
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const env = {
    HOME: cwd, PATH: cwd + ':' + process.env.PATH, GITHUB_OUTPUT: cwd + '/output',
    GITHUB_REPOSITORY: 'example/kit', GITHUB_REPOSITORY_OWNER: 'example', GITHUB_SHA: 'base',
    GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '1', GITHUB_SERVER_URL: 'https://example.invalid',
    BRANCH: branch, REVISION: 'revision', TREE: 'tree', VERSION: '0.2.1',
  };
  const stub = (name, script) => fs.writeFileSync(path.join(cwd, name), '#!/bin/bash\necho "' + name + ' $*" >> calls\n' + script, { mode: 0o755 });
  return { cwd, env, stub, read: file => fs.readFileSync(path.join(cwd, file), 'utf8') };
}

test('follow is manual only and a skipped prepare cannot start either CI job', () => {
  const triggers = workflow.split('\non:\n')[1].split('\npermissions:')[0].replace(/#.*/g, '').trim();
  assert.equal(triggers, 'workflow_dispatch:');
  assert.equal(workflow.match(/if: needs.prepare.outputs.revision != ''/g)?.length, 2);
});

// Exercise the actual job scripts. Neither git nor gh can contact a remote.
function job(t, script, scenario) {
  const { cwd, env, stub, read } = sandbox(t);
  fs.mkdirSync(path.join(cwd, 'vendor'));
  fs.writeFileSync(path.join(cwd, 'vendor/surf-skills.json'), JSON.stringify({ commit: sha }));
  fs.writeFileSync(path.join(cwd, 'package.json'), '{"version":"0.2.0"}');
  fs.writeFileSync(env.GITHUB_OUTPUT, '');
  stub('node', `echo '{"version":"0.2.1"}' > package.json`);
  stub('git', `case "$1" in
    diff) exit 1 ;;
    rev-parse) echo revision ;;
    config|commit|push) exit 0 ;;
    *) exit 90 ;;
  esac`);
  stub('gh', `case "$*" in
    *releases/latest*) if [[ "$SCENARIO" == pending ]]; then echo v0.1.1; else echo v0.2.0; fi ;;
    *matching-refs*) if [[ "$SCENARIO" == branch || "$SCENARIO" == merge ]]; then echo revision; elif [[ "$SCENARIO" == changed ]]; then echo moved; fi ;;
    *'state=open'*) if [[ "$SCENARIO" == pr ]]; then echo 1; else echo 0; fi ;;
    *commits/main*) echo base ;;
    *pulls/1/merge*) echo '{"merged":true,"sha":"merged"}' ;;
    *pulls/1*) echo true ;;
    *pulls*) echo 1 ;;
    *git/commits/merged*) echo tree ;;
    *DELETE*|auth*) exit 0 ;;
    *) exit 91 ;;
  esac`);
  const out = execFileSync('bash', ['-c', script], { cwd, env: { ...env, SCENARIO: scenario }, encoding: 'utf8' });
  return { out, calls: read('calls'), outputs: read('output') };
}

for (const reason of ['pending', 'branch', 'pr']) {
  test('follow exits successfully without pushing or starting CI for ' + reason, t => {
    const { outputs, out, calls } = job(t, prepare, reason);
    assert.equal(outputs, '');
    assert.doesNotMatch(calls, /git (push|commit)/);
    assert.match(out, reason === 'pending' ? /::notice::.*pending manual release/i : /already/i);
  });
}

test('follow uses one branch per upstream commit and only cleans up the merged revision', t => {
  const first = job(t, prepare, 'new');
  assert.ok(first.outputs.includes('branch=' + branch + '\n'));
  assert.ok(first.calls.includes('git push origin HEAD:refs/heads/' + branch));
  const merged = job(t, merge, 'merge');
  assert.match(merged.outputs, /commit=merged/);
  assert.doesNotMatch(job(t, merge, 'changed').calls, /DELETE/);
  assert.doesNotMatch(job(t, merge, 'absent').calls, /DELETE/);
  assert.match(merged.calls, /pulls\/1\/merge[\s\S]*git\/commits\/merged[\s\S]*DELETE .*git\/refs\/heads\/automation\/surf-abcdef123456/);
});

test('follow advances kit references without rewriting a coincidentally equal SDK version', t => {
  const { cwd, env, stub, read } = sandbox(t);
  for (const file of ['vendor/surf-skills.json', 'package.json', '.claude-plugin/plugin.json',
    'templates/_shared/package.json', 'templates/_shared/package-lock.json', 'bin/create-surf-app.mjs',
    'skills/surf/SKILL.md', 'skills/surf-devkit/SKILL.md',
    'packages/sdk/README.md', 'templates/_shared/docs/server-api.md']) {
    fs.cpSync(path.join(REPO_ROOT, file), path.join(cwd, file));
  }
  const { version } = JSON.parse(read('package.json'));
  const [major, minor, patch] = version.split('.');
  const next = [major, minor, Number(patch) + 1].join('.');
  const doc = 'packages/sdk/README.md';
  fs.appendFileSync(path.join(cwd, doc), '\nsurf-sdk-js/' + version + ' surf-devkit/' + version + '\n');
  stub('git', 'printf "' + sha + '\\trefs/heads/main\\n"');
  fs.writeFileSync(path.join(cwd, 'upstream.mjs'), 'globalThis.fetch = async () => new Response("---\\nname: surf\\n---\\nchanged\\n");');
  execFileSync(process.execPath, ['--import', './upstream.mjs', path.join(REPO_ROOT, 'scripts/vendor-surf.mjs'), '--follow'], { cwd, env });
  assert.ok(read(doc).includes('surf-sdk-js/' + version + ' surf-devkit/' + next));
  assert.equal(JSON.parse(read('package.json')).version, next);
  assert.equal(JSON.parse(read('.claude-plugin/plugin.json')).version, next);
  assert.ok(read('bin/create-surf-app.mjs').includes("const KIT_VERSION = '" + next + "'"));
  assert.equal(JSON.parse(read('templates/_shared/package-lock.json')).packages[''].version, next);
  for (const name of ['surf', 'surf-devkit']) assert.ok(read('skills/' + name + '/SKILL.md').includes('/v' + next + '/bin/'));
});

test('publish rejects leading zeros and verifies the release in the intended repository', () => {
  const publish = fs.readFileSync(path.join(REPO_ROOT, 'scripts/publish.sh'), 'utf8');
  const guard = publish.split('\n').find(line => line.startsWith('[[ "$VERSION" =~'));
  const accepts = VERSION => spawnSync('bash', ['-c', guard], { env: { VERSION } }).status === 0;
  assert.ok(accepts('0.2.10'));
  for (const s of ['00.2.0', '0.02.0', '0.2.00']) assert.ok(!accepts(s), s);
  assert.match(publish, /gh release verify .*--repo "\$GITHUB_REPOSITORY"/);
});

// A retry after a failed `gh release create` finds the tag it made the first time.
test('publish can be retried after the tag exists and never moves a tag', t => {
  const commit = 'c'.repeat(40);
  const runPublish = existing => {
    const { cwd, env, stub, read } = sandbox(t);
    stub('git', `[[ "$1" == rev-parse ]] && echo ${commit}; exit 0`);
    stub('node', 'case "$*" in -p*) echo 0.2.0;; esac');
    stub('sha256sum', 'echo hash');
    stub('gh', `case "$*" in
  *commits/main*) echo ${commit};;
  *releases/latest*) echo v0.1.1;;
  *matching-refs/tags/v0.2.0*) echo "${existing}";;
  "release verify"*) echo ${commit};;
esac`);
    const r = spawnSync('bash', [path.join(REPO_ROOT, 'scripts/publish.sh')], {
      cwd, env: { ...env, VERSION: '0.2.0', COMMIT: commit }, encoding: 'utf8' });
    return { status: r.status, calls: read('calls') };
  };
  const fresh = runPublish('');
  assert.equal(fresh.status, 0);
  assert.match(fresh.calls, /gh api repos\/example\/kit\/git\/refs -f ref=refs\/tags\/v0.2.0/);
  assert.match(fresh.calls, /gh release create v0.2.0/);
  const retry = runPublish(commit);
  assert.equal(retry.status, 0);
  assert.doesNotMatch(retry.calls, /git\/refs -f/);
  assert.match(retry.calls, /gh release create v0.2.0/);
  const moved = runPublish('d'.repeat(40));
  assert.notEqual(moved.status, 0);
  assert.doesNotMatch(moved.calls, /git\/refs -f|release create/);
});
