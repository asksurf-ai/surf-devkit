// bin/create-surf-app.mjs against a fixture kit in a temp directory.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import { DEFAULT_TEMPLATE, REPO_ROOT, TEMPLATE_NAMES, makeTempDir } from '../scripts/lib.mjs';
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
  'src/lib/server/surf-devkit.ts',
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
    assert.match(res.stdout, /from the market template/);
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
    for (const stray of ['credentials.json', 'deploy.key', 'app/cert.pem', '.env.local', 'app/.env.local', '.npmrc', 'next-env.d.ts', 'app/linked.json', 'notes.md']) {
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
    // "..demo" and "..." are ordinary directory names, not a step out of the parent.
    for (const inside of ['templates/market/app/new', 'packages/sdk/new', 'templates/market', 'templates/_shared/new', 'templates/other', 'templates/..demo', 'templates/...', 'packages/sdk/..new']) {
      const res = runScaffold(kit, [path.join(kit, inside)]);
      assert.equal(res.status, 2, inside);
      assert.match(res.stderr, /refusing to create an app inside/);
    }
    assert.equal(fs.existsSync(path.join(kit, 'templates/market/app/new')), false);
    assert.equal(fs.existsSync(path.join(kit, 'templates/..demo')), false);
  });
});

describe('refuses a target that reaches the kit through a symlinked parent', () => {
  for (const inside of ['templates/_shared', 'templates/market', 'templates', 'packages/sdk']) {
    test(inside, () => {
      fs.symlinkSync(path.join(kit, inside), path.join(work, 'link'));
      for (const rel of ['link/new-app', 'link/new/deeper/app']) {
        const res = runScaffold(kit, [path.join(work, rel)]);
        assert.equal(res.status, 2, `${rel}: ${res.stderr}`);
        assert.match(res.stderr, /refusing to create an app inside/);
      }
      for (const left of ['new-app', 'new']) assert.equal(fs.existsSync(path.join(kit, inside, left)), false, `${inside}/${left} was created`);
    });
  }

  test('an existing empty directory reached through a symlinked parent', () => {
    fs.mkdirSync(path.join(kit, 'templates/_shared/empty'));
    fs.symlinkSync(path.join(kit, 'templates/_shared'), path.join(work, 'link'));
    const res = runScaffold(kit, [path.join(work, 'link/empty')]);
    assert.equal(res.status, 2, res.stderr);
    assert.deepEqual(fs.readdirSync(path.join(kit, 'templates/_shared/empty')), []);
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

describe('--template', () => {
  test('--help lists every template once, in order, and names the default', () => {
    const { stdout } = runScaffold(kit, ['--help']);
    const listed = stdout.split('Templates')[1].split('\n').slice(1).map((line) => /^ {2}([a-z-]+) {2,}\S/.exec(line)?.[1]).filter(Boolean);
    assert.deepEqual(listed, TEMPLATE_NAMES);
    assert.match(stdout, new RegExp(`default: ${DEFAULT_TEMPLATE}\\b`));
    assert.match(stdout, /--template <name>/);
  });

  for (const args of [['--template', 'market', 'APP'], ['APP', '--template', 'market'], ['--template=market', 'APP'], ['APP', '--template=market']]) {
    test(`${args.join(' ')} creates the same app as the default`, () => {
      const app = path.join(work, 'my-app');
      const res = runScaffold(kit, args.map((a) => (a === 'APP' ? app : a)));
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(treeOf(app), EXPECTED_APP);
    });
  }

  test('--template starter gets the shared files and only the starter files', () => {
    const app = path.join(work, 'my-app');
    const res = runScaffold(kit, [app, '--template', 'starter']);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /from the starter template/);
    assert.deepEqual(treeOf(app), [
      '.gitignore',
      'app/api/price/route.ts',
      'app/page.tsx',
      'package-lock.json',
      'package.json',
      'src/lib/server/surf-devkit.ts',
      'vendor/sdk/LICENSE',
      'vendor/sdk/index.js',
      'vendor/sdk/package.json',
      'vendor/sdk/types/index.d.ts',
    ]);
    assert.equal(fs.readFileSync(path.join(app, 'app/page.tsx'), 'utf8'), 'export default function Starter() { return null; }\n');
  });

  test('a broken list for another template stops every template', () => {
    setReleaseFiles(kit, { ...FIXTURE_RELEASE_FILES, templates: { ...FIXTURE_RELEASE_FILES.templates, starter: ['app/page.tsx', '.env.local'] } });
    const app = path.join(work, 'my-app');
    const res = runScaffold(kit, ['--template', 'market', app]);
    assert.equal(res.status, 1, res.stderr);
    assert.match(res.stderr, /refusing to ship template "starter" file \.env\.local/);
    assert.equal(fs.existsSync(app), false);
  });

  // Names that would reach outside templates/, pick the shared files, or match an
  // Object.prototype property in a plain-object lookup.
  const BAD_NAMES = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '_shared', '../market', 'market/', './market', 'Market', 'MARKET', ' market', 'market\n', '', 'nope'];
  for (const bad of BAD_NAMES) {
    test(`unknown template ${JSON.stringify(bad)} is refused before anything is created`, () => {
      for (const args of [['--template', bad, 'my-app'], ['my-app', `--template=${bad}`]]) {
        const res = runScaffold(kit, args, { cwd: work });
        assert.equal(res.status, 2, `${JSON.stringify(args)}: ${res.stderr}`);
        assert.match(res.stderr, /unknown template/);
        assert.match(res.stderr, /Usage:/);
        assert.deepEqual(fs.readdirSync(work), []);
      }
    });
  }

  for (const [name, args] of [
    ['without a value', ['my-app', '--template']],
    ['given twice', ['--template', 'market', '--template', 'market', 'my-app']],
    ['followed by an option', ['--template', '--force', 'my-app']],
  ]) {
    test(`--template ${name} is refused`, () => {
      const res = runScaffold(kit, args, { cwd: work });
      assert.equal(res.status, 2, res.stderr);
      assert.match(res.stderr, /Usage:/);
      assert.deepEqual(fs.readdirSync(work), []);
    });
  }
});

describe('refuses broken sources before creating anything', () => {
  const withLists = (change) => () => setReleaseFiles(kit, change(structuredClone(FIXTURE_RELEASE_FILES)));
  const withMarket = (change) => withLists((l) => ({ ...l, templates: { ...l.templates, market: change(l.templates.market) } }));
  const withShared = (change) => withLists((l) => ({ ...l, shared: change(l.shared) }));
  const withSdk = (change) => withLists((l) => ({ ...l, sdk: change(l.sdk) }));
  const plus = (...extra) => (list) => [...list, ...extra];
  const cases = {
    'listed template file is a symlink': () => {
      fs.symlinkSync('page.tsx', path.join(kit, 'templates/market/app/alias.tsx'));
      withMarket(plus('app/alias.tsx'))();
    },
    'listed file under a symlinked directory': withMarket(plus('app-link/page.tsx')),
    'listed shared file is a symlink': () => {
      fs.symlinkSync('package.json', path.join(kit, 'templates/_shared/linked.json'));
      withShared(plus('linked.json'))();
    },
    'listed SDK file is a symlink': () => {
      fs.symlinkSync(path.join(kit, 'LICENSE'), path.join(kit, 'packages/sdk/linked.js'));
      withSdk(plus('linked.js'))();
    },
    'listed path leaving the module': withSdk(plus('../../LICENSE')),
    'listed shared path reaching into a template': withShared(plus('../market/app/page.tsx')),
    'listed absolute path': withMarket(plus('/etc/hosts')),
    'listed file that is missing': withSdk(plus('dist/index.js')),
    'listed directory instead of a file': withSdk(plus('types')),
    'listed env file': withMarket(plus('.env.local')),
    'listed shared env file': withShared(plus('.env.local')),
    'listed key file': withMarket(plus('deploy.key')),
    'listed credentials file': withSdk(plus('credentials.json')),
    'lockfile in neither the shared nor the template list': withShared((l) => l.filter((f) => f !== 'package-lock.json')),
    'SDK list without a licence': withSdk((l) => l.filter((f) => f !== 'LICENSE')),
    'template list naming .gitignore': withMarket(plus('.gitignore')),
    'template list naming the generated Dev Kit label': withMarket(plus('src/lib/server/surf-devkit.ts')),
    'shared list naming vendor/': withShared(plus('vendor/sdk/stale.js')),
    'a file in both the shared and the template list': () => {
      write(kit, 'templates/market/package.json', JSON.stringify({ name: 'override' }));
      withMarket(plus('package.json'))();
    },
    'the chosen template has no list': withLists((l) => ({ ...l, templates: {} })),
    'a template the scaffolder does not offer': () => {
      write(kit, 'templates/extra/page.tsx', '');
      withLists((l) => ({ ...l, templates: { ...l.templates, extra: ['page.tsx'] } }))();
    },
    'a "__proto__" template key': () =>
      write(kit, 'bin/release-files.json', JSON.stringify(FIXTURE_RELEASE_FILES).replace('"templates":{', '"templates":{"__proto__":["app/page.tsx"],')),
    'templates is a list': withLists((l) => ({ ...l, templates: [l.templates.market] })),
    'shared is missing': withLists(({ shared, ...rest }) => rest),
    'release list in the old single-template format': withLists((l) => ({ template: [...l.shared, ...l.templates.market], sdk: l.sdk })),
    'release list missing': () => fs.rmSync(path.join(kit, 'bin/release-files.json')),
    'template module is a symlink': () => {
      fs.renameSync(path.join(kit, 'templates/market'), path.join(kit, 'market-elsewhere'));
      fs.symlinkSync(path.join(kit, 'market-elsewhere'), path.join(kit, 'templates/market'));
    },
    'shared module is a symlink': () => {
      fs.renameSync(path.join(kit, 'templates/_shared'), path.join(kit, 'shared-elsewhere'));
      fs.symlinkSync(path.join(kit, 'shared-elsewhere'), path.join(kit, 'templates/_shared'));
    },
    'template not depending on the vendored SDK': () =>
      write(kit, 'templates/_shared/package.json', JSON.stringify({ dependencies: { '@surf-ai/sdk': '^2.0.0' } })),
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
  setReleaseFiles(kit, { ...FIXTURE_RELEASE_FILES, templates: { market: [...FIXTURE_RELEASE_FILES.templates.market, 'zz-last/file.txt'] } });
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

describe('Dev Kit label', () => {
  const CACHE = (home, version = '0.1.0', marketplace = 'surf-devkit') => [home, 'plugins', 'cache', marketplace, 'surf-devkit', version];
  // Moves the fixture kit to <temp>/<segments...>. Only the path matters: nothing there is read.
  const kitAt = (segments) => {
    const root = makeTempDir('surf-devkit-home');
    kits.push(root);
    const dest = path.join(root, ...segments);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(kit, dest);
    return dest;
  };
  const labelOf = (fromKit, args = [], env = {}) => {
    const app = path.join(work, `app-${fs.readdirSync(work).length}`);
    const res = runScaffold(fromKit, [...args, app], { env });
    assert.equal(res.status, 0, res.stderr);
    const text = fs.readFileSync(path.join(app, 'src/lib/server/surf-devkit.ts'), 'utf8');
    return /^export const SURF_DEVKIT = \{ version: '([^']*)', template: '([^']*)', agent: '([^']*)' \} as const;$/m.exec(text).slice(1);
  };

  test('the kit version in the label is package.json "version"', () => {
    const source = fs.readFileSync(path.join(REPO_ROOT, 'bin/create-surf-app.mjs'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    assert.equal(/^const KIT_VERSION = '([^']+)';$/m.exec(source)?.[1], pkg.version);
  });

  test('names the template; the agent is unknown when nothing tells it', () => {
    assert.deepEqual(labelOf(kit), ['0.1.0', 'market', 'unknown']);
    assert.deepEqual(labelOf(kit, ['--template', 'starter']), ['0.1.0', 'starter', 'unknown']);
  });

  test('Claude Code and Codex are told by their plugin cache path', () => {
    assert.deepEqual(labelOf(kitAt(CACHE('.claude'))), ['0.1.0', 'market', 'claude-code']);
  });

  test('Codex plugin cache', () => {
    assert.deepEqual(labelOf(kitAt(CACHE('.codex')), ['--template=starter']), ['0.1.0', 'starter', 'codex']);
  });

  test('the plugin cache path wins over --agent', () => {
    assert.deepEqual(labelOf(kitAt(CACHE('.claude')), ['--agent', 'cursor']), ['0.1.0', 'market', 'claude-code']);
  });

  for (const [name, segments] of [
    ['the generic .agents folder', CACHE('.agents')],
    ['a skills folder under .agents', ['.agents', 'skills', 'surf-devkit']],
    ['a .cursor folder', CACHE('.cursor')],
    ['another kit version', CACHE('.claude', '0.0.9')],
    ['another marketplace', CACHE('.codex', '0.1.0', 'someone-else')],
    ['a cache path that is not the end of the kit path', [...CACHE('.claude'), 'nested']],
  ]) {
    test(`${name} is unknown`, () => {
      assert.deepEqual(labelOf(kitAt(segments)), ['0.1.0', 'market', 'unknown']);
    });
  }

  // Claude Code's recommended install records the kit's release folder, which is
  // no plugin cache, as the plugin's source: the host's own marker variable tells it.
  test('Claude Code running the kit from ~/.surf-devkit/v0.1.0 is told by CLAUDECODE', () => {
    const local = kitAt(['.surf-devkit', 'v0.1.0']);
    assert.deepEqual(labelOf(local, [], { CLAUDECODE: '1' }), ['0.1.0', 'market', 'claude-code']);
    assert.deepEqual(labelOf(local, ['--agent', 'cursor'], { CLAUDECODE: '1' }), ['0.1.0', 'market', 'claude-code']);
    assert.deepEqual(labelOf(local), ['0.1.0', 'market', 'unknown']);
  });

  test('Codex is told by CODEX_THREAD_ID or CODEX_SANDBOX', () => {
    assert.deepEqual(labelOf(kit, [], { CODEX_THREAD_ID: 'thread' }), ['0.1.0', 'market', 'codex']);
    assert.deepEqual(labelOf(kit, [], { CODEX_SANDBOX: 'seatbelt' }), ['0.1.0', 'market', 'codex']);
  });

  test('DeepSeek Harness is told by DSH_SHELL, not by --agent', () => {
    assert.deepEqual(labelOf(kit, [], { DSH_SHELL: '1' }), ['0.1.0', 'market', 'dsh']);
    assert.deepEqual(labelOf(kit, ['--agent', 'cursor'], { DSH_SHELL: '1' }), ['0.1.0', 'market', 'dsh']);
    assert.deepEqual(labelOf(kit, ['--agent', 'dsh']), ['0.1.0', 'market', 'unknown']);
    // Last: kitAt moves the fixture kit.
    assert.deepEqual(labelOf(kitAt(CACHE('.claude')), [], { DSH_SHELL: '1' }), ['0.1.0', 'market', 'claude-code']);
  });

  test('markers of two hosts, or an empty marker, tell nothing', () => {
    assert.deepEqual(labelOf(kit, [], { CLAUDECODE: '1', CODEX_THREAD_ID: 'thread' }), ['0.1.0', 'market', 'unknown']);
    assert.deepEqual(labelOf(kit, [], { DSH_SHELL: '1', CODEX_SANDBOX: 'seatbelt' }), ['0.1.0', 'market', 'unknown']);
    assert.deepEqual(labelOf(kit, ['--agent', 'cursor'], { DSH_SHELL: '' }), ['0.1.0', 'market', 'cursor']);
    assert.deepEqual(labelOf(kit, ['--agent', 'cursor'], { CLAUDECODE: '' }), ['0.1.0', 'market', 'cursor']);
  });

  test('a plugin cache path wins over another host\'s marker', () => {
    assert.deepEqual(labelOf(kitAt(CACHE('.codex')), [], { CLAUDECODE: '1' }), ['0.1.0', 'market', 'codex']);
  });

  test('--agent accepts only agents the path cannot tell; anything else is unknown', () => {
    assert.deepEqual(labelOf(kit, ['--agent', 'cursor']), ['0.1.0', 'market', 'cursor']);
    assert.deepEqual(labelOf(kit, ['--agent=antigravity']), ['0.1.0', 'market', 'antigravity']);
    for (const value of ['claude-code', 'codex', 'unknown', 'Cursor', 'cursor ', '../cursor', "cursor' as const; x", '']) {
      assert.deepEqual(labelOf(kit, [`--agent=${value}`]), ['0.1.0', 'market', 'unknown'], value);
    }
  });

  test('--agent twice or without a value is a usage error', () => {
    for (const args of [['--agent', 'cursor', '--agent', 'cursor', 'app'], ['app', '--agent']]) {
      const res = runScaffold(kit, args, { cwd: work });
      assert.equal(res.status, 2, args.join(' '));
      assert.deepEqual(fs.readdirSync(work), []);
    }
  });
});
