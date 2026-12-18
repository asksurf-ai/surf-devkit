// The Dev Kit label end to end, offline: each real template is generated, then
// the app's own src/lib/server/surf-devkit.ts and vendor/sdk send requests to a
// loopback server that records the User-Agent and counts the requests.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { REPO_ROOT, TEMPLATE_NAMES, childEnv, makeTempDir, missingModule, missingTemplate } from '../scripts/lib.mjs';
import { runScaffold } from './helpers.mjs';

const dirs = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const { version } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json')));
const PLAIN = 'surf-sdk-js/2.0.0';

// Runs in the generated app: one marketPrice call through the vendored SDK with the
// generated label, against a loopback server. Prints the User-Agents the server saw.
const PROBE = `
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const app = process.argv[1];
const { SURF_DEVKIT } = await import(pathToFileURL(path.join(app, 'src/lib/server/surf-devkit.ts')));
const { createSurfClient } = await import(pathToFileURL(path.join(app, 'vendor/sdk/src/index.js')));
const seen = [];
const server = http.createServer((req, res) => {
  seen.push(req.headers['user-agent']);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ symbol: 'BTC', data: [{ timestamp: 1, value: 2 }], meta: {} }));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = 'http://127.0.0.1:' + server.address().port + '/gateway';
await createSurfClient({ baseUrl, devkit: SURF_DEVKIT }).marketPrice({ symbol: 'BTC' });
await createSurfClient({ baseUrl }).marketPrice({ symbol: 'BTC' });
server.close();
console.log(JSON.stringify(seen));
`;

function probe(app, extraEnv = {}) {
  const home = makeTempDir('surf-devkit-home');
  dirs.push(home);
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', PROBE, app], {
    env: childEnv({ HOME: home, USERPROFILE: home, ...extraEnv }),
    encoding: 'utf8',
  });
  return JSON.parse(out);
}

for (const name of TEMPLATE_NAMES) {
  describe(`label: ${name}`, () => {
    const missing = () => missingModule('template') ?? missingModule('sdk') ?? missingTemplate(name);
    let app;
    const generated = () => {
      if (!app) {
        const dir = makeTempDir('surf-devkit-label');
        dirs.push(dir);
        app = path.join(dir, 'app');
        const res = runScaffold(REPO_ROOT, ['--template', name, '--agent', 'cursor', app]);
        assert.equal(res.status, 0, res.stderr);
      }
      return app;
    };

    test('every SDK client in surf-client.ts gets the generated label', (t) => {
      if (missing()) return t.skip(missing());
      const text = fs.readFileSync(path.join(generated(), 'src/lib/server/surf-client.ts'), 'utf8');
      const calls = text.match(/createSurfClient\([^)]*\)/g) ?? [];
      assert.ok(calls.length > 0);
      // Other options may come first (portfolio passes a per-call timeout), but every
      // call sets the label, last, so no spread after it can override it.
      for (const call of calls) {
        assert.match(call, /^createSurfClient\(\{ (?:\.\.\.\w+, )*devkit: SURF_DEVKIT \}\)$/, call);
      }
      assert.match(text, /^import \{ SURF_DEVKIT \} from '\.\/surf-devkit\.ts';$/m);
    });

    test('a data request carries the label; the plain SDK client does not; no extra request', (t) => {
      if (missing()) return t.skip(missing());
      assert.deepEqual(probe(generated()), [`${PLAIN} surf-devkit/${version} template/${name} agent/cursor`, PLAIN]);
    });

    test('DO_NOT_TRACK=1 leaves the label out', (t) => {
      if (missing()) return t.skip(missing());
      assert.deepEqual(probe(generated(), { DO_NOT_TRACK: '1' }), [PLAIN, PLAIN]);
    });
  });
}

// Runs the generated market app's own src/lib/server/surf-client.ts (not a client
// built here): 'server-only' resolves to an empty module and '@surf-ai/sdk' to the
// app's vendor/sdk, as in a Next.js server build. Requests to the public API are
// sent to a loopback server that records each User-Agent.
const APP_PROBE = `
import http from 'node:http';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const app = process.argv[1];
const sdk = pathToFileURL(path.join(app, 'vendor/sdk/src/index.js')).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true };
    if (specifier === '@surf-ai/sdk') return { url: sdk, shortCircuit: true };
    return next(specifier, context);
  },
});
const seen = [];
const server = http.createServer((req, res) => {
  seen.push(req.headers['user-agent']);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ data: [{ timestamp: 1, value: 2 }], meta: {} }));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const loopback = 'http://127.0.0.1:' + server.address().port;
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => {
  const target = new URL(String(url));
  if (target.origin !== 'https://api.asksurf.ai') throw new Error('unexpected request to ' + target.origin);
  return realFetch(loopback + target.pathname + target.search, init);
};
const { getMarketSnapshot } = await import(pathToFileURL(path.join(app, 'src/lib/server/surf-client.ts')).href);
await getMarketSnapshot({ forceRefresh: true });
server.close();
console.log(JSON.stringify(seen));
`;

describe('label: the market app\'s own surf-client.ts', () => {
  const missing = () => missingModule('template') ?? missingModule('sdk') ?? missingTemplate('market');
  let app;
  const generated = () => {
    if (!app) {
      const dir = makeTempDir('surf-devkit-label');
      dirs.push(dir);
      app = path.join(dir, 'app');
      const res = runScaffold(REPO_ROOT, ['--template', 'market', '--agent', 'antigravity', app]);
      assert.equal(res.status, 0, res.stderr);
    }
    return app;
  };
  const runApp = (extraEnv = {}) => {
    const home = makeTempDir('surf-devkit-home');
    dirs.push(home);
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', APP_PROBE, generated()], {
      env: childEnv({ HOME: home, USERPROFILE: home, SURF_AUTH_MODE: 'anonymous', ...extraEnv }),
      encoding: 'utf8',
    });
    return JSON.parse(out);
  };

  test('every request the app makes carries the label', (t) => {
    if (missing()) return t.skip(missing());
    const seen = runApp();
    assert.ok(seen.length > 0, 'the market snapshot made no request');
    assert.deepEqual(new Set(seen), new Set([`${PLAIN} surf-devkit/${version} template/market agent/antigravity`]));
  });

  test('DO_NOT_TRACK=1 leaves it out of every request', (t) => {
    if (missing()) return t.skip(missing());
    const seen = runApp({ DO_NOT_TRACK: '1' });
    assert.ok(seen.length > 0, 'the market snapshot made no request');
    assert.deepEqual(new Set(seen), new Set([PLAIN]));
  });
});
