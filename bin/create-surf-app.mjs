#!/usr/bin/env node
// Create a new Surf app from one of the kit's templates and the bundled @surf-ai/sdk.
//
//   node bin/create-surf-app.mjs [--template <name>] [--agent <name>] <new-directory>
//
// --template may come before or after the directory; without it the app is
// made from the default template (market). --agent is for the surf-app skill
// (see "Dev Kit label" below); people do not need it.
//
// Needs only Node.js: no install step, no network, no git. Works from a git
// checkout, a `git archive` download or an unpacked npm tarball of this repository.
//
// Safety rules:
// - Only the files named in bin/release-files.json are copied: there is no
//   directory walk, so stray files next to the template or the SDK (env files,
//   keys, build output, symlinks) can never reach a generated app.
// - Template names come from the fixed TEMPLATES list in this file. A name is
//   looked up there before it is used in any path, so names such as "_shared",
//   "../x" or "__proto__" are refused as unknown.
// - An app is the shared files (templates/_shared) plus the chosen template's
//   files. A path listed in both is an error: a template cannot replace a shared file.
// - Each listed source must be a regular file reached without any symlink.
// - The target must not exist, or be an empty directory that is not a symlink.
// - Every file is created with O_EXCL, so nothing that already exists is overwritten.
// - Every destination path is checked to stay inside the target.
// - On failure, only the files and directories this run created are removed.
//
// Dev Kit label: the app also gets src/lib/server/surf-devkit.ts, which its
// surf-client.ts passes to the SDK so the app's Surf data requests carry
// "surf-devkit/<kit version> template/<template> agent/<agent>" in their
// User-Agent. It holds only values from the fixed lists here. The agent comes
// from the kit's own install path when it is a known plugin cache, else from
// the marker variable that agent itself sets for the commands it runs (only
// whether it is set; never its value), else from --agent when that names an
// agent that cannot be told either way, else "unknown". Nothing else is read
// for it: no other variable, no home directory, no other files.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATES_DIR = path.join(KIT_ROOT, 'templates');
const SHARED_DIR = path.join(TEMPLATES_DIR, '_shared');
const SDK_DIR = path.join(KIT_ROOT, 'packages', 'sdk');
const SDK_NAME = '@surf-ai/sdk';
const SDK_DEPENDENCY_SPEC = 'file:./vendor/sdk';
const SDK_VENDOR_DIR = path.join('vendor', 'sdk');

// Every template this kit can create, in the order --help lists them. A name
// must be here and in bin/release-files.json; the Map lookup also keeps
// Object.prototype names ("constructor", "__proto__") from ever matching.
const TEMPLATES = new Map([
  ['starter', 'The smallest SDK example: one route and a BTC price chart'],
  ['market', 'BTC and ETH prices, a 30-day chart and candlesticks'],
  ['screener', 'Top tokens by market cap: filter, sort and a heatmap'],
  ['portfolio', 'Holdings and 24h net-worth change of an EVM wallet'],
  ['research', 'One project: fundamentals, funding and Surf AI news'],
  ['social', 'Trending projects, KOL ranking and fear & greed'],
]);
const DEFAULT_TEMPLATE = 'market';
// Must equal package.json "version" (test/scaffold.test.mjs checks).
const KIT_VERSION = '0.1.0';
const PLUGIN_NAME = 'surf-devkit';
const DEVKIT_LABEL_FILE = 'src/lib/server/surf-devkit.ts';
// Plugin caches that hold the whole kit at <home>/<dir>/plugins/cache/<marketplace>/<plugin>/<version>
// (docs/agents.md, "Where the files land").
const PLUGIN_CACHE_AGENTS = new Map([
  ['.claude', 'claude-code'],
  ['.codex', 'codex'],
]);
// Variables a host sets in the environment of every command it runs. Claude Code
// keeps a cache copy of a local-marketplace plugin but also records its folder
// (~/.surf-devkit/<tag>), so the kit's path alone cannot always tell it. Only
// presence counts, and only when exactly one host's marker is set.
const HOST_MARKERS = new Map([
  ['claude-code', ['CLAUDECODE']],
  ['codex', ['CODEX_THREAD_ID', 'CODEX_SANDBOX']],
  ['dsh', ['DSH_SHELL']],
]);
// Agents the path and the markers above do not cover; the skill may name them
// with --agent. Claude Code and Codex are not here: they are told by path or
// marker only, so a skill run elsewhere cannot claim them.
const SELF_REPORTED_AGENTS = new Set(['cursor', 'antigravity']);
// Templates whose data the Surf API serves only to an API key (wallet endpoints).
const KEY_REQUIRED = new Set(['portfolio']);

const templateLines = [...TEMPLATES].map(([name, about]) => `  ${name.padEnd(10)} ${about}`).join('\n');
const USAGE = `Usage: node bin/create-surf-app.mjs [--template <name>] <new-directory>

Creates a Next.js app that reads Surf data through @surf-ai/sdk.
The directory must not exist yet, or must be empty.

Templates (default: ${DEFAULT_TEMPLATE}):
${templateLines}

The app's Surf data requests name this kit version, the template and the
coding agent in their User-Agent, for usage counts. Set DO_NOT_TRACK=1 when
running the app to leave that out. (--agent <name> is set by the surf-app skill.)`;

// The generated app's .gitignore. The template's own .gitignore is not copied:
// npm leaves .gitignore files out of packed tarballs, so copying it would make
// apps created from a tarball differ from apps created from a git checkout.
// A template's own .gitignore, where it has one, must stay identical to this
// (test/release-files.test.mjs).
// vendor/ is deliberately NOT ignored: vendor/sdk is committed so that a fresh
// clone of the app installs with npm ci.
const APP_GITIGNORE = `# dependencies (vendor/sdk is committed on purpose: npm ci needs it)
node_modules/

# Next.js build output
.next/
out/
next-env.d.ts
*.tsbuildinfo

# Environment files hold your API key. Keep all of them out of git.
.env
.env.*

# private tool and deploy settings
.npmrc
.vercel/
*.pem

# logs, caches and OS files
npm-debug.log*
coverage/
.DS_Store
`;

class UsageError extends Error {}

// Release file lists, paths relative to templates/_shared, templates/<name> and
// packages/sdk:
//   { "shared": [...], "templates": { "<name>": [...] }, "sdk": [...] }
// test/release-files.test.mjs keeps them equal to the git-tracked template files
// and the SDK's npm pack contents (scripts/release-files.mjs writes them).
const RELEASE_FILES = path.join(KIT_ROOT, 'bin', 'release-files.json');
const PLAIN_RELATIVE_PATH = /^(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9._@+-]+(\/[A-Za-z0-9._@+-]+)*$/;

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  // Only a whole ".." segment leaves the parent; "..demo" is a child named "..demo".
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`cannot read ${path.relative(KIT_ROOT, file)}: ${err.message}`);
  }
}

// Checks one listed path and returns its absolute source path. Every component
// is lstat-ed, so a symlinked directory or file anywhere on the way is refused.
function listedSource(root, rel, label) {
  if (typeof rel !== 'string' || !PLAIN_RELATIVE_PATH.test(rel)) {
    throw new Error(`${label}: ${JSON.stringify(rel)} is not a plain relative path`);
  }
  const parts = rel.split('/');
  let current = root;
  for (const [i, part] of parts.entries()) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    const shown = path.relative(KIT_ROOT, current);
    if (!stat) throw new Error(`${label}: ${shown} does not exist`);
    if (stat.isSymbolicLink()) throw new Error(`${label}: refusing symlink ${shown}`);
    const last = i === parts.length - 1;
    if (last ? !stat.isFile() : !stat.isDirectory()) throw new Error(`${label}: ${shown} is not a regular ${last ? 'file' : 'directory'}`);
  }
  return current;
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

// Defence in depth: secret-bearing names are refused even if someone lists them.
const SECRET_NAME = /(^|\/)(\.env(?!\.example$)[^/]*|\.npmrc|credentials[^/]*\.json|[^/]+\.(pem|key|p12|pfx))$/;

function checkList(label, list, { allowEmpty = false } = {}) {
  if (!Array.isArray(list) || (!allowEmpty && list.length === 0)) {
    throw new Error(`bin/release-files.json: ${label} must be a ${allowEmpty ? '' : 'non-empty '}list`);
  }
  if (new Set(list).size !== list.length) throw new Error(`bin/release-files.json: ${label} lists a file twice`);
  const bad = list.find((rel) => typeof rel === 'string' && SECRET_NAME.test(rel));
  if (bad) throw new Error(`bin/release-files.json: refusing to ship ${label} file ${bad}`);
}

function checkAppList(label, list, options) {
  checkList(label, list, options);
  if (list.some((rel) => rel === '.gitignore' || rel === DEVKIT_LABEL_FILE || (typeof rel === 'string' && rel.startsWith('vendor/')))) {
    throw new Error(`bin/release-files.json: ${label} must not list .gitignore, ${DEVKIT_LABEL_FILE} or vendor/ (all are written by this script)`);
  }
}

// Reads and checks the whole release list, then returns the three lists one app
// is made from. Every template's list is checked, not only the chosen one.
function readReleaseFiles(name) {
  const lists = readJson(RELEASE_FILES);
  if (!isObject(lists) || !isObject(lists.templates)) throw new Error('bin/release-files.json: "templates" must be an object');
  checkAppList('"shared"', lists.shared, { allowEmpty: true });
  checkList('"sdk"', lists.sdk);
  for (const required of ['package.json', 'LICENSE']) {
    if (!lists.sdk.includes(required)) throw new Error(`bin/release-files.json: sdk must include ${required}`);
  }
  const shared = new Set(lists.shared);
  for (const [key, list] of Object.entries(lists.templates)) {
    if (!TEMPLATES.has(key)) throw new Error(`bin/release-files.json: unknown template ${JSON.stringify(key)}`);
    const label = `template "${key}"`;
    checkAppList(label, list);
    const both = list.find((rel) => shared.has(rel));
    if (both) throw new Error(`bin/release-files.json: ${label} and "shared" both list ${both}`);
    for (const required of ['package.json', 'package-lock.json']) {
      if (!shared.has(required) && !list.includes(required)) throw new Error(`bin/release-files.json: ${label} must include ${required} (or "shared" must)`);
    }
  }
  if (!Object.hasOwn(lists.templates, name)) throw new Error(`bin/release-files.json has no files for template ${name}`);
  return { shared: lists.shared, template: lists.templates[name], sdk: lists.sdk };
}

function sourceFiles(name) {
  const lists = readReleaseFiles(name);
  // The module directories themselves must be real directories, not links elsewhere.
  const moduleDirs = ['templates', `templates/${name}`, 'packages', 'packages/sdk'];
  if (lists.shared.length > 0) moduleDirs.push('templates/_shared');
  for (const rel of moduleDirs) {
    const stat = fs.lstatSync(path.join(KIT_ROOT, rel), { throwIfNoEntry: false });
    if (!stat?.isDirectory()) throw new Error(`${rel} must be a directory in the kit, not a symlink or file`);
  }
  const templateDir = path.join(TEMPLATES_DIR, name);
  const shared = lists.shared.map((rel) => ({ from: listedSource(SHARED_DIR, rel, 'shared'), to: rel }));
  const template = lists.template.map((rel) => ({ from: listedSource(templateDir, rel, 'template'), to: rel }));
  const sdk = lists.sdk.map((rel) => ({ from: listedSource(SDK_DIR, rel, 'sdk'), to: path.join(SDK_VENDOR_DIR, rel) }));

  const sdkPkg = readJson(path.join(SDK_DIR, 'package.json'));
  if (sdkPkg.name !== SDK_NAME) throw new Error(`packages/sdk/package.json is not ${SDK_NAME}`);
  const appPkg = [...shared, ...template].find((entry) => entry.to === 'package.json').from;
  const spec = readJson(appPkg).dependencies?.[SDK_NAME];
  if (spec !== SDK_DEPENDENCY_SPEC) {
    throw new Error(`${path.relative(KIT_ROOT, appPkg)} must depend on "${SDK_NAME}": "${SDK_DEPENDENCY_SPEC}" (found ${JSON.stringify(spec)})`);
  }
  return [...shared, ...template, ...sdk];
}

// Refuses a path inside the kit's templates or SDK, by its given and its real path.
function refuseKitSource(target) {
  for (const source of [TEMPLATES_DIR, SDK_DIR]) {
    const real = fs.realpathSync(source);
    if (target === source || isInside(source, target) || target === real || isInside(real, target)) {
      throw new UsageError(`refusing to create an app inside ${path.relative(KIT_ROOT, source)}`);
    }
  }
}

// The path target will have once created: symlinks in its nearest existing
// ancestor resolved, the parts that do not exist yet appended unchanged.
function eventualRealPath(target) {
  const missing = [];
  let existing = target;
  while (!fs.existsSync(existing)) {
    missing.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  return path.join(fs.realpathSync(existing), ...missing);
}

// Validates the target and returns { dir, created }, where dir is its real path.
// A symlinked parent can point into the kit, so the boundary is checked on the
// given path, on the real path before anything is created, and again on the
// real path of the directory that was created or found.
function prepareTarget(arg) {
  const target = path.resolve(arg);
  refuseKitSource(target);
  refuseKitSource(eventualRealPath(target));

  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat) {
    if (stat.isSymbolicLink()) throw new UsageError(`${arg} is a symlink; choose a new directory`);
    if (!stat.isDirectory()) throw new UsageError(`${arg} already exists and is not a directory`);
    if (fs.readdirSync(target).length > 0) throw new UsageError(`${arg} is not empty; choose a new directory`);
    const dir = fs.realpathSync(target);
    refuseKitSource(dir);
    return { dir, created: false };
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.mkdirSync(target); // not recursive: fails if something appeared in the meantime
  const dir = fs.realpathSync(target);
  try {
    refuseKitSource(dir);
  } catch (err) {
    fs.rmdirSync(target);
    throw err;
  }
  return { dir, created: true };
}

function writeApp(targetDir, entries, createdPaths) {
  const ensureDir = (relDir) => {
    if (relDir === '' || relDir === '.') return;
    ensureDir(path.dirname(relDir));
    const abs = path.join(targetDir, relDir);
    const stat = fs.lstatSync(abs, { throwIfNoEntry: false });
    if (stat) {
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`${relDir} is in the way`);
      return;
    }
    fs.mkdirSync(abs);
    createdPaths.push(abs);
  };

  for (const { to, content, mode } of entries) {
    const dest = path.resolve(targetDir, to);
    if (!isInside(targetDir, dest)) throw new Error(`refusing to write outside the target: ${to}`);
    ensureDir(path.dirname(path.relative(targetDir, dest)));
    // 'wx' = O_CREAT | O_EXCL: fails if anything (even a dangling symlink) exists there.
    const fd = fs.openSync(dest, 'wx', mode);
    createdPaths.push(dest);
    try {
      fs.writeFileSync(fd, content);
    } finally {
      fs.closeSync(fd);
    }
  }
}

function removeCreated(createdPaths) {
  for (const p of [...createdPaths].reverse()) {
    try {
      const stat = fs.lstatSync(p);
      if (stat.isDirectory()) fs.rmdirSync(p);
      else fs.unlinkSync(p);
    } catch {
      // Leave anything we cannot remove; it is reported below.
    }
  }
}

function fileEntry({ from, to }) {
  const stat = fs.statSync(from);
  return { to, content: fs.readFileSync(from), mode: stat.mode & 0o111 ? 0o755 : 0o644 };
}

// The coding agent for the Dev Kit label: a known plugin cache in the kit's own
// path, else the one host whose marker variable is set, else a self-reported
// agent that neither can show, else 'unknown'. String checks on KIT_ROOT and the
// presence of the HOST_MARKERS variables; nothing is read from disk.
function labelAgent(kitRoot, env, reported) {
  const parts = kitRoot.split(path.sep);
  const [home, plugins, cache, marketplace, plugin, version] = parts.slice(-6);
  const fromPath =
    parts.length >= 7 && plugins === 'plugins' && cache === 'cache' && marketplace === PLUGIN_NAME && plugin === PLUGIN_NAME && version === KIT_VERSION
      ? PLUGIN_CACHE_AGENTS.get(home)
      : undefined;
  if (fromPath) return fromPath;
  const marked = [...HOST_MARKERS].filter(([, names]) => names.some((name) => Boolean(env[name])));
  if (marked.length === 1) return marked[0][0];
  if (marked.length > 1) return 'unknown';
  return SELF_REPORTED_AGENTS.has(reported) ? reported : 'unknown';
}

function devkitLabelEntry(template, agent) {
  // Only fixed values reach this file: KIT_VERSION, a TEMPLATES key and a listed agent.
  const label = `{ version: '${KIT_VERSION}', template: '${template}', agent: '${agent}' }`;
  const content = `// Written by create-surf-app. surf-client.ts passes this to the Surf SDK, which adds
// "surf-devkit/<version> template/<template> agent/<agent>" to the User-Agent of
// this app's Surf data requests, for Dev Kit usage counts only. It adds no request
// and sends nothing else. DO_NOT_TRACK=1 (or SURF_TELEMETRY_DISABLED=1, or
// DISABLE_TELEMETRY=1) when running the app leaves it out; see docs/server-api.md.
export const SURF_DEVKIT = ${label} as const;
`;
  return { to: DEVKIT_LABEL_FILE, content, mode: 0o644 };
}

function parseArgs(argv) {
  if (argv.includes('-h') || argv.includes('--help')) return { help: true };
  let template;
  let agent;
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    let name;
    if (arg === '--agent' || arg.startsWith('--agent=')) {
      if (arg === '--agent' && i + 1 === argv.length) throw new UsageError('--agent needs a name');
      if (agent !== undefined) throw new UsageError('--agent given more than once');
      // Any other value becomes "unknown": the label must never stop an app from being made.
      agent = arg === '--agent' ? argv[(i += 1)] : arg.slice('--agent='.length);
      continue;
    }
    if (arg === '--template') {
      if (i + 1 === argv.length) throw new UsageError('--template needs a template name');
      i += 1;
      name = argv[i];
    } else if (arg.startsWith('--template=')) {
      name = arg.slice('--template='.length);
    } else if (arg.startsWith('-')) {
      throw new UsageError(`unknown option ${arg}`);
    } else {
      positional.push(arg);
      continue;
    }
    if (template !== undefined) throw new UsageError('--template given more than once');
    if (!TEMPLATES.has(name)) throw new UsageError(`unknown template ${JSON.stringify(name)}; choose one of: ${[...TEMPLATES.keys()].join(', ')}`);
    template = name;
  }
  if (positional.length !== 1) throw new UsageError('expected exactly one argument: the new directory');
  const [dir] = positional;
  if (dir.trim() === '' || dir.includes('\0')) throw new UsageError('the directory name is empty or invalid');
  return { dir, template: template ?? DEFAULT_TEMPLATE, agent };
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    console.error(`create-surf-app: ${err.message}\n\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }

  // Read and check every source before touching the target.
  let entries;
  try {
    entries = [
      ...sourceFiles(args.template).map(fileEntry),
      { to: '.gitignore', content: APP_GITIGNORE, mode: 0o644 },
      devkitLabelEntry(args.template, labelAgent(KIT_ROOT, process.env, args.agent)),
    ];
  } catch (err) {
    console.error(`create-surf-app: ${err.message}`);
    return 1;
  }

  let target;
  try {
    target = prepareTarget(args.dir);
  } catch (err) {
    console.error(`create-surf-app: ${err.message}`);
    return err instanceof UsageError ? 2 : 1;
  }

  const createdPaths = target.created ? [target.dir] : [];
  try {
    writeApp(target.dir, entries, createdPaths);
  } catch (err) {
    removeCreated(createdPaths);
    const left = fs.existsSync(target.dir) && target.created ? ` (could not fully remove ${target.dir})` : '';
    console.error(`create-surf-app: ${err.message}; nothing was kept${left}`);
    return 1;
  }

  const relative = path.relative(process.cwd(), target.dir);
  const shown = relative === '' ? '.' : relative.startsWith('..') ? target.dir : relative;
  if (KEY_REQUIRED.has(args.template)) {
    console.log(`Created ${shown} from the ${args.template} template

Next steps:
  cd ${shown}
  npm ci --ignore-scripts
  npm run dev

Then open:
  http://127.0.0.1:3000

This template needs a Surf API key: wallet data is not served anonymously.
Save a key with the surf CLI, or put SURF_API_KEY in .env.local, never in a
NEXT_PUBLIC_ variable. Each wallet lookup is billed to that key. Without a
key the page still loads and its API route answers 401.`);
    return 0;
  }
  console.log(`Created ${shown} from the ${args.template} template

Next steps:
  cd ${shown}
  npm ci --ignore-scripts
  env -u SURF_API_KEY SURF_AUTH_MODE=anonymous npm run dev

Then open:
  http://127.0.0.1:3000

The last command runs on the free anonymous daily allowance and ignores any saved key.
Plain "npm run dev" uses SURF_API_KEY, else the key saved by the surf CLI, else anonymous.
Put your own key in .env.local only, never in a NEXT_PUBLIC_ variable.`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
