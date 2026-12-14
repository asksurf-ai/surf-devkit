// Rules of scripts/check-public.mjs, on made-up examples. Examples are assembled
// from fragments so this file does not trip the scan it tests.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanFile } from '../scripts/check-public.mjs';

const j = (...parts) => parts.join('');
const rulesFor = (file, text) => scanFile(file, Buffer.from(text)).map((f) => f.rule);

test('flags private hosts and paths', () => {
  const cases = {
    'tailnet-host': j('https://build-box.example-tailnet', '.ts', '.net/'),
    'cluster-dns': j('http://api.default', '.svc.cluster', '.local:8080'),
    'aws-account-arn': j('arn:aws:iam::', '123456789012', ':role/example'),
    'aws-ecr-registry': j('123456789012', '.dkr.ecr', '.us-east-1.amazonaws.com/app'),
    'local-home-path': j('/Us', 'ers/jdoe/projects/app'),
  };
  for (const [rule, text] of Object.entries(cases)) {
    assert.ok(rulesFor('README.md', text).includes(rule), `${rule} not flagged in ${text}`);
  }
  assert.ok(rulesFor(j('docs/jdoe', '.ts', '.net.md'), 'ok').some((r) => r === 'tailnet-host (in path)'));
});

test('example home directories in tests are allowed', () => {
  assert.deepEqual(rulesFor('test/x.test.js', j('/Us', 'ers/alice/secret /home/', 'fake-user/.surf')), []);
});

test('flags credentials but not placeholders or labelled fakes', () => {
  const secrets = {
    'aws-access-key-id': j('AKIA', 'ABCDEFGHIJKLMNOP'),
    'github-token': j('gh', 'p_', 'a'.repeat(36)),
    'private-key-block': j('-----BEGIN RSA ', 'PRIVATE KEY-----'),
    'api-secret-key': j('sk', '-ant-', 'A1b2'.repeat(8)),
    'jwt': j('eyJ', 'hbGciOiJIUzI1', '.eyJ', 'zdWIiOiIxMjM0', '.abcdefghijklmnop'),
    'surf-api-key-value': j('SURF_', 'API_KEY=', 'abcd1234efgh5678ijkl'),
    'url-with-password': j('postgres://app:', 'hunter22secret', '@db.example.com/x'),
  };
  for (const [rule, text] of Object.entries(secrets)) {
    assert.ok(rulesFor('notes.md', text).includes(rule), `${rule} not flagged`);
  }
  for (const fake of [j('sk', '-test-FAKE-', '0000-not-a-real-key'), j('SURF_', 'API_KEY=', 'dummy-test-value-123')]) {
    assert.deepEqual(rulesFor('test/x.test.js', fake), [], fake);
  }
  for (const placeholder of [j('SURF_', 'API_KEY='), j('SURF_', 'API_KEY=<YOUR_KEY>'), j('SURF_', 'API_KEY=$SURF_KEY_FROM_PAGE'), 'sk-...', 'surf auth --api-key <YOUR_KEY>']) {
    assert.deepEqual(rulesFor('README.md', placeholder), [], placeholder);
  }
});

test('flags secret-bearing and binary files, allows small images', () => {
  assert.ok(rulesFor('templates/market/.env.local', '').includes('env-file'));
  assert.deepEqual(rulesFor('templates/market/.env.example', 'SURF_API_KEY=\n'), []);
  assert.ok(rulesFor('.npmrc', '').includes('npmrc'));
  assert.ok(rulesFor('deploy/id_ed25519', '').includes('key-material'));
  assert.ok(rulesFor('surf-devkit-0.1.0.tgz', '').includes('archive-or-binary'));
  assert.ok(rulesFor('yarn.lock', '').includes('non-npm-lockfile'));
  const binary = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01]);
  assert.deepEqual(scanFile('bin/tool', binary).map((f) => f.rule), ['unexpected-binary']);
  assert.deepEqual(scanFile('app/favicon.ico', binary), []);
  assert.deepEqual(scanFile('app/big.png', Buffer.concat([binary, Buffer.alloc(600 * 1024)])).map((f) => f.rule), ['binary-too-large']);
});

test('lockfile: public registry with integrity, and only the vendored SDK may be local', () => {
  const NEXT = { version: '16.0.0', resolved: 'https://registry.npmjs.org/next/-/next-16.0.0.tgz', integrity: 'sha512-AAAA', funding: { url: 'https://example.com/sponsor' } };
  const lock = (packages) =>
    JSON.stringify({
      packages: {
        '': { dependencies: { next: '16.0.0' } },
        'node_modules/next': NEXT,
        'node_modules/@surf-ai/sdk': { resolved: 'vendor/sdk', link: true },
        'vendor/sdk': { version: '2.0.0' },
        ...packages,
      },
    });
  assert.deepEqual(rulesFor('package-lock.json', lock({})), []);
  const bad = {
    'lock-source-not-public-registry (node_modules/next)': { 'node_modules/next': { ...NEXT, resolved: 'https://registry.example-mirror.com/next/-/next-16.0.0.tgz' } },
    'lock-missing-integrity (node_modules/next)': { 'node_modules/next': { ...NEXT, integrity: undefined } },
    'lock-unexpected-link (node_modules/tools)': { 'node_modules/tools': { resolved: '../tools', link: true } },
    'lock-unexpected-link (node_modules/@surf-ai/sdk)': { 'node_modules/@surf-ai/sdk': { resolved: '../sdk', link: true } },
    'lock-unexpected-local-package (packages/tools)': { 'packages/tools': { version: '1.0.0' } },
    'lock-install-script (node_modules/next)': { 'node_modules/next': { ...NEXT, hasInstallScript: true } },
  };
  for (const [rule, packages] of Object.entries(bad)) {
    assert.ok(rulesFor('package-lock.json', lock(packages)).includes(rule), rule);
  }
  for (const resolved of ['git+ssh://git@github.com/x/next.git', 'http://10.0.0.5:4873/next.tgz']) {
    assert.ok(rulesFor('package-lock.json', lock({ 'node_modules/next': { ...NEXT, resolved } })).includes('lock-source-not-public-registry (node_modules/next)'), resolved);
  }
});
