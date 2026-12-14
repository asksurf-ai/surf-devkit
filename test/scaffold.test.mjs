// bin/create-surf-app.mjs against a fixture kit in a temp directory.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import { makeTempDir } from '../scripts/lib.mjs';
import { FIXTURE_RELEASE_FILES, makeFixtureKit, runScaffold, setReleaseFiles, treeOf, write } from './helpers.mjs';

const kits = [];
let kit;
let work;

beforeEach(() => {
  kit = makeFixtureKit();
  work = makeTempDir('surf-devkit-work');
  kits.push(kit, work);
});
after(() => {
  for (const dir of kits) fs.rmSync(dir, { recursive: true, force: true });
});

const EXPECTED_APP = [
  '.env.example',
  '.gitignore',
  'app/api/market/route.ts',
  'app/page.tsx',
  'bin/tool.sh',
  'package-lock.json',
  'package.json',
  'vendor/sdk/LICENSE',
  'vendor/sdk/index.js',
  'vendor/sdk/package.json',
  'vendor/sdk/types/index.d.ts',
];

describe('happy path', () => {
  test('creates the app from the listed template and SDK files only', () => {
    const app = path.join(work, 'my-app');
    const res = runScaffold(kit, [app]);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(treeOf(app), EXPECTED_APP);
    assert.equal(fs.readFileSync(path.join(app, 'vendor/sdk/index.js'), 'utf8'), 'export function createSurfClient() {}\n');
    assert.equal(fs.readFileSync(path.join(app, 'vendor/sdk/LICENSE'), 'utf8'), 'sdk licence\n');
    assert.match(res.stdout, /SURF_AUTH_MODE=anonymous npm run dev/);
    // Next steps are pasted into a terminal: npm ci without install scripts, no
    // trailing comments (interactive zsh runs `#` as a command), the URL on its own line.
    assert.match(res.stdout, /^ {2}npm ci --ignore-scripts$/m);
    assert.doesNotMatch(res.stdout, /\s#/);
    assert.match(res.stdout, /^ {2}http:\/\/127\.0\.0\.1:3000$/m);
  });

  test('writes its own .gitignore that keeps env files out of git', () => {
    const app = path.join(work, 'my-app');
    assert.equal(runScaffold(kit, [app]).status, 0);
    const ignore = fs.readFileSync(path.join(app, '.gitignore'), 'utf8');
    assert.doesNotMatch(ignore, /template-only-rule/);
    const lines = ignore.split('\n');
    for (const line of ['.env', '.env.*', '.npmrc', 'node_modules/', '.next/']) {
      assert.ok(lines.includes(line), `.gitignore lacks ${line}`);
    }
    assert.ok(!lines.some((line) => line.startsWith('!')), 'no exceptions to the ignore rules');
    assert.ok(!lines.some((line) => /^\/?vendor(\/|$)/.test(line)), 'vendor/sdk must stay committable');
  });

  test('keeps the executable bit and uses 0644 for other files', () => {
    const app = path.join(work, 'my-app');
    assert.equal(runScaffold(kit, [app]).status, 0);
    assert.equal(fs.statSync(path.join(app, 'bin/tool.sh')).mode & 0o777, 0o755);
    assert.equal(fs.statSync(path.join(app, 'package.json')).mode & 0o777, 0o644);
  });

  test('accepts an existing empty directory and a relative path', () => {
    fs.mkdirSync(path.join(work, 'empty'));
    const res = runScaffold(kit, ['empty'], { cwd: work });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(treeOf(path.join(work, 'empty')), EXPECTED_APP);
  });

  test('stray files and symlinks next to the sources never reach the app', () => {
    const app = path.join(work, 'my-app');
    assert.equal(runScaffold(kit, [app]).status, 0);
    const files = treeOf(app);
    for (const stray of ['credentials.json', 'deploy.key', 'app/cert.pem', '.env.local', 'app/.env.local', '.npmrc', 'next-env.d.ts', 'app/linked.json']) {
      assert.ok(!files.includes(stray), stray);
    }
    assert.ok(!files.some((f) => /^(node_modules|\.next|app-link)\//.test(f) || f.includes('stale') || f.includes('README') || f.includes('test/')));
    assert.ok(!files.some((f) => fs.lstatSync(path.join(app, f)).isSymbolicLink()));
  });
});

describe('refuses bad targets without touching them', () => {
  test('non-empty directory', () => {
    write(work, 'busy/keep.txt', 'mine');
    const res = runScaffold(kit, [path.join(work, 'busy')]);
    assert.equal(res.status, 2);
    assert.match(res.stderr, /not empty/);
    assert.deepEqual(treeOf(path.join(work, 'busy')), ['keep.txt']);
    assert.equal(fs.readFileSync(path.join(work, 'busy/keep.txt'), 'utf8'), 'mine');
  });

  test('existing file', () => {
    write(work, 'file', 'mine');
    const res = runScaffold(kit, [path.join(work, 'file')]);
    assert.equal(res.status, 2);
    assert.equal(fs.readFileSync(path.join(work, 'file'), 'utf8'), 'mine');
  });

  test('symlink to an empty directory', () => {
    fs.mkdirSync(path.join(work, 'real'));
    fs.symlinkSync(path.join(work, 'real'), path.join(work, 'link'));
    const res = runScaffold(kit, [path.join(work, 'link')]);
    assert.equal(res.status, 2);
    assert.match(res.stderr, /symlink/);
    assert.deepEqual(fs.readdirSync(path.join(work, 'real')), []);
  });

  test('dangling symlink', () => {
    fs.symlinkSync(path.join(work, 'nowhere'), path.join(work, 'dangling'));
    const res = runScaffold(kit, [path.join(work, 'dangling')]);
    assert.equal(res.status, 2);
    assert.equal(fs.existsSync(path.join(work, 'nowhere')), false);
  });

  test('a directory inside the template or the SDK source', () => {
    for (const inside of ['templates/market/app/new', 'packages/sdk/new', 'templates/market']) {
      const res = runScaffold(kit, [path.join(kit, inside)]);
      assert.equal(res.status, 2, inside);
      assert.match(res.stderr, /refusing to create an app inside/);
    }
    assert.equal(fs.existsSync(path.join(kit, 'templates/market/app/new')), false);
  });
});

describe('bad arguments', () => {
  for (const [name, args] of [['no argument', []], ['two arguments', ['a', 'b']], ['unknown option', ['--force', 'a']], ['blank name', ['  ']]]) {
    test(name, () => {
      const res = runScaffold(kit, args, { cwd: work });
      assert.equal(res.status, 2);
      assert.match(res.stderr, /Usage:/);
      assert.deepEqual(fs.readdirSync(work), []);
    });
  }

  test('--help prints usage and exits 0', () => {
    const res = runScaffold(kit, ['--help']);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /Usage:/);
  });
});

describe('refuses broken sources before creating anything', () => {
  const withList = (part, list) => () => setReleaseFiles(kit, { ...FIXTURE_RELEASE_FILES, [part]: list });
  const cases = {
    'listed template file is a symlink': () => {
      fs.symlinkSync('page.tsx', path.join(kit, 'templates/market/app/alias.tsx'));
      withList('template', [...FIXTURE_RELEASE_FILES.template, 'app/alias.tsx'])();
    },
    'listed file under a symlinked directory': withList('template', [...FIXTURE_RELEASE_FILES.template, 'app-link/page.tsx']),
    'listed SDK file is a symlink': () => {
      fs.symlinkSync(path.join(kit, 'LICENSE'), path.join(kit, 'packages/sdk/linked.js'));
      withList('sdk', [...FIXTURE_RELEASE_FILES.sdk, 'linked.js'])();
    },
    'listed path leaving the module': withList('sdk', [...FIXTURE_RELEASE_FILES.sdk, '../../LICENSE']),
    'listed absolute path': withList('template', [...FIXTURE_RELEASE_FILES.template, '/etc/hosts']),
    'listed file that is missing': withList('sdk', [...FIXTURE_RELEASE_FILES.sdk, 'dist/index.js']),
    'listed directory instead of a file': withList('sdk', [...FIXTURE_RELEASE_FILES.sdk, 'types']),
    'listed env file': withList('template', [...FIXTURE_RELEASE_FILES.template, '.env.local']),
    'listed key file': withList('template', [...FIXTURE_RELEASE_FILES.template, 'deploy.key']),
    'listed credentials file': withList('sdk', [...FIXTURE_RELEASE_FILES.sdk, 'credentials.json']),
    'template list without the lockfile': withList('template', FIXTURE_RELEASE_FILES.template.filter((f) => f !== 'package-lock.json')),
    'SDK list without a licence': withList('sdk', FIXTURE_RELEASE_FILES.sdk.filter((f) => f !== 'LICENSE')),
    'template list naming .gitignore': withList('template', [...FIXTURE_RELEASE_FILES.template, '.gitignore']),
    'release list missing': () => fs.rmSync(path.join(kit, 'bin/release-files.json')),
    'template module is a symlink': () => {
      fs.renameSync(path.join(kit, 'templates/market'), path.join(kit, 'market-elsewhere'));
      fs.symlinkSync(path.join(kit, 'market-elsewhere'), path.join(kit, 'templates/market'));
    },
    'template not depending on the vendored SDK': () =>
      write(kit, 'templates/market/package.json', JSON.stringify({ dependencies: { '@surf-ai/sdk': '^2.0.0' } })),
  };
  for (const [name, breakIt] of Object.entries(cases)) {
    test(name, () => {
      breakIt();
      const app = path.join(work, 'my-app');
      const res = runScaffold(kit, [app]);
      assert.equal(res.status, 1, res.stderr);
      assert.equal(fs.existsSync(app), false, 'target must not be created');
    });
  }
});

test('a failed write removes only what this run created', () => {
  // Another process drops files into the (empty, validated) target just before
  // the first write; a later write then hits EEXIST. The run must fail, remove
  // its own files and directories, and leave the foreign ones alone.
  write(kit, 'templates/market/zz-last/file.txt', 'template');
  setReleaseFiles(kit, { ...FIXTURE_RELEASE_FILES, template: [...FIXTURE_RELEASE_FILES.template, 'zz-last/file.txt'] });
  const app = path.join(work, 'empty');
  fs.mkdirSync(app);
  const preload = path.join(work, 'race.mjs');
  fs.writeFileSync(
    preload,
    `import fs from 'node:fs';
const open = fs.openSync;
let raced = false;
fs.openSync = (file, flags, mode) => {
  if (!raced && flags === 'wx') {
    raced = true;
    fs.writeFileSync(${JSON.stringify(path.join(app, 'foreign.txt'))}, 'not ours');
    fs.mkdirSync(${JSON.stringify(path.join(app, 'zz-last'))});
    fs.writeFileSync(${JSON.stringify(path.join(app, 'zz-last', 'file.txt'))}, 'not ours');
  }
  return open(file, flags, mode);
};
`,
  );
  const res = runScaffold(kit, [app], { nodeArgs: ['--import', preload] });
  assert.equal(res.status, 1, res.stderr);
  assert.match(res.stderr, /nothing was kept/);
  assert.deepEqual(treeOf(app), ['foreign.txt', 'zz-last/file.txt']);
  assert.equal(fs.readFileSync(path.join(app, 'zz-last/file.txt'), 'utf8'), 'not ours');
});
