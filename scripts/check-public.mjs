#!/usr/bin/env node
// Release gate: nothing private may ship in this public repository or its packages.
//
//   node scripts/check-public.mjs
//
// Scans (1) every git-tracked file, (2) the real `npm pack` tarball of the root
// package and (3) the real `npm pack` tarball of packages/sdk for private hosts
// and paths, credentials, secret-bearing files, unexpected binaries and lockfile
// entries that do not come from the public npm registry with an integrity hash.
//
// Credential patterns are assembled from fragments so this file does not match itself.

import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, gitTrackedFiles, isMain, listFiles, makeTempDir, missingModule, packAndUnpack } from './lib.mjs';

const j = (...parts) => parts.join('');

// Private infrastructure that must never appear in a public repository. Generic
// patterns only: a list of project-specific names belongs in a private
// pre-release gate kept outside this repository. Matched case-insensitively.
const CONTENT_RULES = [
  { id: 'tailnet-host', re: /[a-z0-9-]+\.ts\.net\b/i },
  { id: 'cluster-dns', re: /\.svc\.cluster\.local\b/i },
  { id: 'aws-account-arn', re: /arn:aws:[a-z0-9-]*:[a-z0-9-]*:\d{12}:/ },
  { id: 'aws-ecr-registry', re: /\b\d{12}\.dkr\.ecr\./ },
  // Home directories, except conventional example user names used in tests and docs.
  { id: 'local-home-path', re: /(?:\/Users\/|\/home\/|[A-Z]:\\Users\\)(?!(?:alice|alex|bob|runner|user|username|example|fake[\w-]*)[\\/])[A-Za-z0-9._-]+[\\/]/ },
];

// Credentials. Matched case-sensitively; each needs enough entropy-like length
// that placeholders such as "sk-..." or "<YOUR_KEY>" do not trigger. A match that
// labels itself as fake (FAKE, dummy, not-a-real, example) is a test value.
const SECRET_RULES = [
  { id: 'private-key-block', re: new RegExp(j('-----BEGIN ', '[A-Z ]*', 'PRIVATE KEY', '-----')) },
  { id: 'aws-access-key-id', re: new RegExp(j('\\b(?:AK', '|AS)IA', '[0-9A-Z]{16}\\b')) },
  { id: 'github-token', re: new RegExp(j('\\bgh', '[pousr]_', '[A-Za-z0-9]{36,}')) },
  { id: 'github-fine-grained-token', re: new RegExp(j('github', '_pat_', '[A-Za-z0-9_]{40,}')) },
  { id: 'npm-token', re: new RegExp(j('\\bnpm', '_[A-Za-z0-9]{36}\\b')) },
  { id: 'slack-token', re: new RegExp(j('\\bxox', '[abprs]-', '[A-Za-z0-9-]{10,}')) },
  { id: 'api-secret-key', re: new RegExp(j('\\bsk', '-(?:ant-|proj-|live-)?', '[A-Za-z0-9_-]{24,}')) },
  { id: 'stripe-key', re: new RegExp(j('\\b(?:sk|rk)', '_live_', '[A-Za-z0-9]{16,}')) },
  { id: 'google-api-key', re: new RegExp(j('\\bAI', 'za', '[0-9A-Za-z_-]{35}\\b')) },
  { id: 'jwt', re: new RegExp(j('\\beyJ', '[A-Za-z0-9_-]{10,}\\.eyJ', '[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}')) },
  { id: 'npmrc-auth', re: new RegExp(j('_auth', '(?:Token)?\\s*=\\s*\\S')) },
  { id: 'url-with-password', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"]+:[^\s/@'"]{6,}@/i },
  // SURF_API_KEY=<value> with something that is not obviously a placeholder.
  { id: 'surf-api-key-value', re: new RegExp(j('SURF_', 'API_KEY', '\\s*[=:]\\s*["\']?(?![<$\\s"\'{]|your|YOUR|xxx|\\.\\.\\.)[A-Za-z0-9_\\-]{16,}')) },
];

const FAKE_VALUE = /fake|dummy|not-a-real|example|placeholder/i;

const SECRET_FILE_RULES = [
  { id: 'env-file', test: (base) => (base === '.env' || base.startsWith('.env.')) && base !== '.env.example' },
  { id: 'npmrc', test: (base) => base === '.npmrc' },
  { id: 'key-material', test: (base) => /\.(pem|key|p12|pfx|jks|keystore|ppk)$/i.test(base) || /^id_(rsa|dsa|ecdsa|ed25519)/.test(base) },
  { id: 'credential-file', test: (base) => /^(credentials|secrets?|service-account)[^/]*\.json$/i.test(base) },
  { id: 'database-file', test: (base) => /\.(sqlite3?|db)$/i.test(base) },
  { id: 'archive-or-binary', test: (base) => /\.(tgz|tar|gz|zip|7z|rar|exe|dll|so|dylib|node|jar|class|pyc|wasm|bin)$/i.test(base) },
  // Generated apps install with npm ci; other lockfiles would bypass the registry check.
  { id: 'non-npm-lockfile', test: (base) => ['yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'].includes(base) },
];

// Binary files allowed in the template (icons, fonts), with a size cap.
const ALLOWED_BINARY = /\.(png|jpe?g|gif|webp|avif|ico|woff2?)$/i;
const MAX_BINARY_BYTES = 512 * 1024;
const PUBLIC_REGISTRY = 'https://registry.npmjs.org/';

// Returns a list of { file, rule, line } findings for one file. Exported for tests.
export function scanFile(relPath, buffer) {
  const findings = [];
  const base = path.posix.basename(relPath);
  for (const rule of SECRET_FILE_RULES) {
    if (rule.test(base)) findings.push({ file: relPath, rule: rule.id, line: 0 });
  }
  for (const rule of CONTENT_RULES) {
    if (rule.re.test(relPath)) findings.push({ file: relPath, rule: `${rule.id} (in path)`, line: 0 });
  }

  const sample = buffer.subarray(0, 8192);
  if (sample.includes(0)) {
    if (!ALLOWED_BINARY.test(base)) findings.push({ file: relPath, rule: 'unexpected-binary', line: 0 });
    else if (buffer.length > MAX_BINARY_BYTES) findings.push({ file: relPath, rule: 'binary-too-large', line: 0 });
    return findings;
  }

  const lines = buffer.toString('utf8').split('\n');
  lines.forEach((text, i) => {
    for (const rule of CONTENT_RULES) {
      if (rule.re.test(text)) findings.push({ file: relPath, rule: rule.id, line: i + 1 });
    }
    for (const rule of SECRET_RULES) {
      const global = new RegExp(rule.re.source, `${rule.re.flags}g`);
      for (const [match] of text.matchAll(global)) {
        if (!FAKE_VALUE.test(match)) findings.push({ file: relPath, rule: rule.id, line: i + 1 });
      }
    }
  });
  if (/^(package-lock|npm-shrinkwrap)\.json$/.test(base)) findings.push(...checkLockEntries(relPath, buffer));
  return findings;
}

// Local links allowed in an npm lockfile: the generated app's vendored SDK only.
const ALLOWED_LOCK_LINKS = new Map([['node_modules/@surf-ai/sdk', 'vendor/sdk']]);
const ALLOWED_LOCAL_PACKAGES = new Set(['', 'vendor/sdk']);

// Every package in an npm lockfile must come from the public registry with an
// integrity hash. The only local entries allowed are the vendored SDK and its link.
function checkLockEntries(relPath, buffer) {
  let lock;
  try {
    lock = JSON.parse(buffer.toString('utf8'));
  } catch {
    return [{ file: relPath, rule: 'lockfile-not-json', line: 0 }];
  }
  const findings = [];
  const fail = (rule, key) => findings.push({ file: relPath, rule: `${rule} (${key})`, line: 0 });
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    if (!key.includes('node_modules/')) {
      if (!ALLOWED_LOCAL_PACKAGES.has(key)) fail('lock-unexpected-local-package', key);
      continue;
    }
    if (entry.link) {
      if (ALLOWED_LOCK_LINKS.get(key) !== entry.resolved) fail('lock-unexpected-link', key);
      continue;
    }
    if (typeof entry.resolved !== 'string' || !entry.resolved.startsWith(PUBLIC_REGISTRY)) fail('lock-source-not-public-registry', key);
    if (typeof entry.integrity !== 'string' || !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(entry.integrity)) fail('lock-missing-integrity', key);
    // Packages with install scripts would run code at install time; none are allowed.
    if (entry.hasInstallScript) fail('lock-install-script', key);
  }
  return findings;
}

export function scanTree(root, files, label) {
  const findings = [];
  for (const rel of files) {
    const abs = path.join(root, rel);
    const stat = fs.lstatSync(abs);
    if (stat.isSymbolicLink()) {
      findings.push({ file: rel, rule: 'symlink', line: 0 });
      continue;
    }
    findings.push(...scanFile(rel, fs.readFileSync(abs)));
  }
  return findings.map((f) => ({ ...f, source: label }));
}

// Files the root tarball must and must not contain.
function checkRootTarballContents(files) {
  const problems = [];
  for (const required of ['package.json', 'LICENSE', 'README.md', 'bin/create-surf-app.mjs', 'bin/release-files.json', 'templates/_shared/package-lock.json']) {
    if (!files.includes(required)) problems.push(`root tarball is missing ${required}`);
  }
  for (const f of files) {
    if (/^(test|scripts|\.github)\//.test(f) || /(^|\/)node_modules\//.test(f) || /(^|\/)\.next\//.test(f) || /^templates\/[^/]+\/vendor\//.test(f)) {
      problems.push(`root tarball should not contain ${f}`);
    }
  }
  return problems;
}

function main() {
  const findings = [];
  const problems = [];
  const tracked = gitTrackedFiles();
  findings.push(...scanTree(REPO_ROOT, tracked, 'git'));
  console.log(`scanned ${tracked.length} git-tracked files`);

  const tmp = makeTempDir('surf-devkit-pack');
  try {
    const rootPack = packAndUnpack(REPO_ROOT, tmp);
    const rootFiles = listFiles(rootPack.root);
    findings.push(...scanTree(rootPack.root, rootFiles, 'npm pack (root)'));
    problems.push(...checkRootTarballContents(rootFiles));
    console.log(`scanned ${rootFiles.length} files in ${path.basename(rootPack.tarball)}`);

    const sdkMissing = missingModule('sdk');
    if (sdkMissing) {
      console.log(`SKIP sdk tarball: ${sdkMissing}`);
    } else {
      const sdkPack = packAndUnpack(path.join(REPO_ROOT, 'packages', 'sdk'), tmp);
      const sdkFiles = listFiles(sdkPack.root);
      findings.push(...scanTree(sdkPack.root, sdkFiles, 'npm pack (packages/sdk)'));
      console.log(`scanned ${sdkFiles.length} files in ${path.basename(sdkPack.tarball)}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  for (const f of findings) {
    // Print the location and rule only, never the matching text: it may be a secret.
    problems.push(`${f.source}: ${f.file}${f.line ? `:${f.line}` : ''} ${f.rule}`);
  }
  if (problems.length > 0) {
    console.error(`public check failed (${problems.length}):\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
  } else {
    console.log('public check passed');
  }
}

if (isMain(import.meta.url)) main();
