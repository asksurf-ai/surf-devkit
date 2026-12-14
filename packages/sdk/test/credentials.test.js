import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AUTH_SOURCE, readMacKeychain, resolveAuth } from '../src/credentials.js';

// Recognisably fake. No test reads a real keychain, home directory or environment.
const FAKE_KEY = 'sk-test-FAKE-0000-not-a-real-key';
const OTHER_FAKE_KEY = 'sk-test-FAKE-1111-not-a-real-key';

function fakeDeps({ env = {}, platform = 'darwin', keychain, config } = {}) {
  const calls = { keychain: 0, readFile: [] };
  return {
    calls,
    env,
    platform,
    homedir: () => '/home/fake-user',
    readMacKeychain: async () => {
      calls.keychain += 1;
      if (keychain instanceof Error) throw keychain;
      return keychain;
    },
    readTextFile: async (path) => {
      calls.readFile.push(path);
      if (config instanceof Error) throw config;
      if (config === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return config;
    },
  };
}

const base64Entry = (key) => `go-keyring-base64:${Buffer.from(key).toString('base64')}\n`;
const hexEntry = (key) => `go-keyring-encoded:${Buffer.from(key).toString('hex')}\n`;
const cliConfig = (key) => JSON.stringify({ 'surf:default': { api_key: key }, telemetry_disabled: true });

test('anonymous mode never reads the keychain or the CLI config', async () => {
  const deps = fakeDeps({ env: { SURF_AUTH_MODE: 'anonymous' }, keychain: base64Entry(FAKE_KEY) });
  assert.deepEqual(await resolveAuth({}, deps), { source: AUTH_SOURCE.ANONYMOUS });
  assert.equal(deps.calls.keychain, 0);
  assert.equal(deps.calls.readFile.length, 0);
});

test('anonymous mode plus SURF_API_KEY is a config error that does not echo the key', async () => {
  const deps = fakeDeps({ env: { SURF_AUTH_MODE: 'anonymous', SURF_API_KEY: FAKE_KEY } });
  await assert.rejects(resolveAuth({}, deps), (err) => {
    assert.equal(err.code, 'CONFIG_ERROR');
    assert.equal(err.status, 500);
    assert.match(err.message, /SURF_API_KEY/);
    assert.ok(!err.message.includes(FAKE_KEY));
    return true;
  });
});

test('anonymous authMode option plus apiKey option is a config error', async () => {
  await assert.rejects(resolveAuth({ authMode: 'anonymous', apiKey: FAKE_KEY }, fakeDeps()), { code: 'CONFIG_ERROR' });
});

// An env whose SURF_API_KEY is a counting getter: proves the key value is never read.
function countingEnv(base = {}, key = FAKE_KEY) {
  const env = { ...base };
  const reads = { count: 0 };
  Object.defineProperty(env, 'SURF_API_KEY', {
    enumerable: true,
    get() {
      reads.count += 1;
      return key;
    },
  });
  return { env, reads };
}

test('authMode "auto" cannot override SURF_AUTH_MODE=anonymous', async () => {
  const deps = fakeDeps({ env: { SURF_AUTH_MODE: 'anonymous' }, keychain: base64Entry(FAKE_KEY), config: cliConfig(FAKE_KEY) });
  assert.deepEqual(await resolveAuth({ authMode: 'auto' }, deps), { source: 'anonymous' });
  assert.equal(deps.calls.keychain, 0);
  assert.equal(deps.calls.readFile.length, 0);
});

test('anonymous env plus authMode "auto" plus SURF_API_KEY fails closed without reading the key', async () => {
  const { env, reads } = countingEnv({ SURF_AUTH_MODE: 'anonymous' });
  const deps = fakeDeps({ env, keychain: base64Entry(FAKE_KEY), config: cliConfig(FAKE_KEY) });
  await assert.rejects(resolveAuth({ authMode: 'auto' }, deps), { code: 'CONFIG_ERROR', message: /SURF_API_KEY/ });
  assert.equal(reads.count, 0, 'SURF_API_KEY value was read');
  assert.equal(deps.calls.keychain, 0);
  assert.equal(deps.calls.readFile.length, 0);
});

test('anonymous authMode option plus SURF_API_KEY fails closed without reading the key', async () => {
  const { env, reads } = countingEnv();
  const deps = fakeDeps({ env });
  await assert.rejects(resolveAuth({ authMode: 'anonymous' }, deps), { code: 'CONFIG_ERROR' });
  assert.equal(reads.count, 0);
  assert.equal(deps.calls.keychain + deps.calls.readFile.length, 0);
});

test('anonymous mode with SURF_API_KEY defined but empty is still a conflict', async () => {
  await assert.rejects(resolveAuth({}, fakeDeps({ env: { SURF_AUTH_MODE: 'anonymous', SURF_API_KEY: '' } })), {
    code: 'CONFIG_ERROR',
  });
});

test('anonymous env plus an apiKey option is a conflict', async () => {
  const deps = fakeDeps({ env: { SURF_AUTH_MODE: 'anonymous' } });
  await assert.rejects(resolveAuth({ apiKey: FAKE_KEY }, deps), (err) => {
    assert.equal(err.code, 'CONFIG_ERROR');
    assert.ok(!err.message.includes(FAKE_KEY));
    return true;
  });
});

test('without machine credentials, SURF_API_KEY, the keychain and the config file are all untouched', async () => {
  const { env, reads } = countingEnv();
  const deps = fakeDeps({ env, keychain: base64Entry(FAKE_KEY), config: cliConfig(FAKE_KEY) });
  assert.deepEqual(await resolveAuth({}, deps, { useMachineCredentials: false }), { source: 'anonymous' });
  assert.equal(reads.count, 0);
  assert.equal(deps.calls.keychain, 0);
  assert.equal(deps.calls.readFile.length, 0);
});

test('an invalid SURF_AUTH_MODE is rejected even when the option is valid', async () => {
  await assert.rejects(resolveAuth({ authMode: 'auto' }, fakeDeps({ env: { SURF_AUTH_MODE: 'anon' } })), {
    code: 'CONFIG_ERROR',
  });
});

test('an unknown auth mode is rejected rather than treated as auto', async () => {
  await assert.rejects(resolveAuth({}, fakeDeps({ env: { SURF_AUTH_MODE: 'anon' } })), { code: 'CONFIG_ERROR' });
});

test('apiKey option wins over SURF_API_KEY, and neither store is read', async () => {
  const deps = fakeDeps({ env: { SURF_API_KEY: OTHER_FAKE_KEY }, keychain: base64Entry(OTHER_FAKE_KEY) });
  assert.deepEqual(await resolveAuth({ apiKey: FAKE_KEY }, deps), { source: 'option', apiKey: FAKE_KEY });
  assert.equal(deps.calls.keychain, 0);
});

test('SURF_API_KEY wins over the CLI key', async () => {
  const deps = fakeDeps({ env: { SURF_API_KEY: ` ${FAKE_KEY} ` }, keychain: base64Entry(OTHER_FAKE_KEY) });
  assert.deepEqual(await resolveAuth({}, deps), { source: 'env', apiKey: FAKE_KEY });
  assert.equal(deps.calls.keychain, 0);
});

test('an empty SURF_API_KEY counts as unset', async () => {
  const deps = fakeDeps({ env: { SURF_API_KEY: '', SURF_AUTH_MODE: '' } });
  assert.deepEqual(await resolveAuth({}, deps), { source: 'anonymous' });
});

test('decodes a go-keyring base64 keychain entry', async () => {
  const deps = fakeDeps({ keychain: base64Entry(FAKE_KEY) });
  assert.deepEqual(await resolveAuth({}, deps), { source: 'cli-keychain', apiKey: FAKE_KEY });
  assert.equal(deps.calls.readFile.length, 0);
});

test('decodes a legacy go-keyring hex keychain entry', async () => {
  assert.deepEqual(await resolveAuth({}, fakeDeps({ keychain: hexEntry(FAKE_KEY) })), {
    source: 'cli-keychain',
    apiKey: FAKE_KEY,
  });
});

test('accepts an unprefixed keychain entry as is', async () => {
  assert.deepEqual(await resolveAuth({}, fakeDeps({ keychain: `${FAKE_KEY}\n` })), {
    source: 'cli-keychain',
    apiKey: FAKE_KEY,
  });
});

test('falls back to ~/.surf/config.json when the keychain has no entry', async () => {
  const deps = fakeDeps({ keychain: undefined, config: cliConfig(FAKE_KEY) });
  assert.deepEqual(await resolveAuth({}, deps), { source: 'cli-config', apiKey: FAKE_KEY });
  assert.deepEqual(deps.calls.readFile, ['/home/fake-user/.surf/config.json']);
});

test('does not call the macOS keychain on other platforms', async () => {
  const deps = fakeDeps({ platform: 'linux', keychain: base64Entry(OTHER_FAKE_KEY), config: cliConfig(FAKE_KEY) });
  assert.deepEqual(await resolveAuth({}, deps), { source: 'cli-config', apiKey: FAKE_KEY });
  assert.equal(deps.calls.keychain, 0);
});

test('no key anywhere resolves to anonymous', async () => {
  assert.deepEqual(await resolveAuth({}, fakeDeps({ config: JSON.stringify({ telemetry_disabled: false }) })), {
    source: 'anonymous',
  });
});

test('a keychain that fails to read is an error, not a fallback to anonymous', async () => {
  const failure = Object.assign(new Error('keychain locked'), { code: 'CREDENTIAL_ERROR', status: 500 });
  await assert.rejects(resolveAuth({}, fakeDeps({ keychain: failure, config: cliConfig(FAKE_KEY) })), failure);
});

test('an unreadable CLI config is a credential error', async () => {
  const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
  await assert.rejects(resolveAuth({}, fakeDeps({ platform: 'linux', config: denied })), {
    code: 'CREDENTIAL_ERROR',
    message: /EACCES/,
  });
});

test('a corrupt CLI config is a credential error', async () => {
  await assert.rejects(resolveAuth({}, fakeDeps({ platform: 'linux', config: '{not json' })), { code: 'CREDENTIAL_ERROR' });
});

test('a key with a line break is rejected without echoing it', async () => {
  const deps = fakeDeps({ keychain: base64Entry(`${FAKE_KEY}\r\nX-Injected: 1`) });
  await assert.rejects(resolveAuth({}, deps), (err) => {
    assert.equal(err.code, 'CONFIG_ERROR');
    assert.ok(!err.message.includes(FAKE_KEY));
    return true;
  });
});

test('readMacKeychain calls /usr/bin/security with fixed arguments and no shell', async () => {
  let seen;
  const run = (file, args, opts, cb) => {
    seen = { file, args, opts };
    cb(null, 'stored-value\n');
  };
  assert.equal(await readMacKeychain(run), 'stored-value\n');
  assert.equal(seen.file, '/usr/bin/security');
  assert.deepEqual(seen.args, ['find-generic-password', '-s', 'surf-cli', '-a', 'surf:default', '-w']);
  assert.ok(!seen.opts.shell);
  assert.ok(seen.opts.timeout > 0);
});

test('readMacKeychain treats exit 44 (item not found) as missing', async () => {
  const run = (_file, _args, _opts, cb) => cb(Object.assign(new Error('not found'), { code: 44 }), '', '');
  assert.equal(await readMacKeychain(run), undefined);
});

test('readMacKeychain turns other failures into a credential error', async () => {
  const run = (_file, _args, _opts, cb) => cb(Object.assign(new Error('interaction not allowed'), { code: 36 }), '', 'secret-ish');
  await assert.rejects(readMacKeychain(run), (err) => {
    assert.equal(err.code, 'CREDENTIAL_ERROR');
    assert.match(err.message, /exit 36/);
    assert.ok(!err.message.includes('secret-ish'));
    return true;
  });
});

test('readMacKeychain reports a timeout', async () => {
  const run = (_file, _args, _opts, cb) => cb(Object.assign(new Error('killed'), { killed: true, code: null }), '', '');
  await assert.rejects(readMacKeychain(run), { code: 'CREDENTIAL_ERROR', message: /timed out/ });
});
