// Shared local checks for INSTALL.md step 3 checkouts. Never update a checkout in place.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const REPO = 'asksurf-ai/surf-devkit';
export const ORIGIN = `https://github.com/${REPO}.git`;
export const TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.replace(/^v/, '').split('.').map(BigInt));
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  }
  return 0;
}

export function checkRelease(dir, tag, expectedObject) {
  const git = (...args) => execFileSync('git', ['--no-optional-locks', '-C', dir, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000,
  }).trim();
  if (!TAG.test(tag) || !fs.lstatSync(dir).isDirectory() ||
      !fs.lstatSync(path.join(dir, 'INSTALL.md')).isFile() ||
      git('config', '--get', 'remote.origin.url') !== ORIGIN ||
      git('rev-parse', 'HEAD') !== git('rev-parse', `refs/tags/${tag}^{commit}`) ||
      (expectedObject && git('rev-parse', `refs/tags/${tag}`) !== expectedObject) ||
      git('status', '--porcelain', '--untracked-files=all') ||
      'v' + JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin/plugin.json'))).version !== tag) {
    throw new Error('Expected a clean, verified Dev Kit release. Run INSTALL.md step 3.');
  }
}
