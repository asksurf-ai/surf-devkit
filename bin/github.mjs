#!/usr/bin/env node
// Shared anonymous GitHub REST API (via curl) and Surf CLI attestation lookup.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compareVersions, REPO, TAG } from './release.mjs';

export const FIRST_SELF_UPDATING_CLI = '1.0.12';
export const CLI_REPO = 'asksurf-ai/surf-cli';
export const CLI_WORKFLOW_REPO = 'https://github.com/asksurf-ai/surf-cli';
export const CLI_WORKFLOW_PATH = '.github/workflows/release.yml';
export const CLI_RELEASE_REF = /^refs\/tags\/v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;
export const OBJECT_ID = /^[0-9a-f]{40}$/;

const SHA256 = /^[0-9a-f]{64}$/i;
const ALLOWED_HOSTS = new Set(['api.github.com']);
const STATEMENT_TYPE = 'https://in-toto.io/Statement/v1';
const PROVENANCE_V1 = 'https://slsa.dev/provenance/v1';
const IN_TOTO_PAYLOAD = 'application/vnd.in-toto+json';

export function curlGetJson(url, options = {}) {
  let parsed;
  try { parsed = new URL(url); } catch { return { ok: false, kind: 'network' }; }
  if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error('Disallowed host: ' + parsed.hostname);
  }
  let raw;
  try {
    raw = execFileSync(
      'curl',
      ['-sS', '--connect-timeout', '10', '--max-time', '60', '-H', 'Accept: application/vnd.github+json', '-w', '\\n%{http_code}', url],
      { encoding: 'utf8', timeout: options.timeout ?? 60_000, stdio: ['ignore', 'pipe', 'ignore'] },
    );
  } catch {
    return { ok: false, kind: 'network' };
  }
  const split = raw.lastIndexOf('\n');
  if (split < 0) return { ok: false, kind: 'network' };
  const status = Number(raw.slice(split + 1).trim());
  const body = raw.slice(0, split);
  if (!Number.isInteger(status) || status < 100) return { ok: false, kind: 'network' };
  if (status === 404) return { ok: false, kind: 'not-found', status };
  if (status === 403 || status === 429) return { ok: false, kind: 'refused', status };
  if (status !== 200) return { ok: false, kind: 'http', status };
  try {
    return { ok: true, status, data: JSON.parse(body) };
  } catch {
    return { ok: false, kind: 'invalid-json', status };
  }
}

export function fetchLatestReleaseAnonymous(repo = REPO, options = {}) {
  return curlGetJson(`https://api.github.com/repos/${repo}/releases/latest`, options);
}

export function fetchTagObjectAnonymous(tag, repo = REPO, options = {}) {
  if (typeof tag !== 'string' || !TAG.test(tag)) return { ok: false, kind: 'invalid-response' };
  const res = curlGetJson(`https://api.github.com/repos/${repo}/git/ref/tags/${tag}`, options);
  if (!res.ok) return res;
  const sha = res.data?.object?.sha;
  if (typeof sha !== 'string' || !OBJECT_ID.test(sha)) return { ok: false, kind: 'invalid-response' };
  return { ok: true, tagObject: sha };
}

export function parseCliAttestations(input, digest, { expectedRef, minVersion = FIRST_SELF_UPDATING_CLI } = {}) {
  if (typeof digest !== 'string' || !SHA256.test(digest)) return null;
  const target = digest.toLowerCase();
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch { return null; }
  }
  if (!data || !Array.isArray(data.attestations) || data.attestations.length === 0) return null;

  const refs = [];
  for (const entry of data.attestations) {
    const envelope = entry?.bundle?.dsseEnvelope;
    if (envelope?.payloadType !== IN_TOTO_PAYLOAD || typeof envelope.payload !== 'string') continue;
    let stmt;
    try {
      stmt = JSON.parse(Buffer.from(envelope.payload, 'base64').toString('utf8'));
    } catch {
      continue;
    }
    if (stmt?._type !== STATEMENT_TYPE || stmt.predicateType !== PROVENANCE_V1) continue;
    if (!Array.isArray(stmt.subject)) continue;
    const hasSubject = stmt.subject.some(
      (s) => typeof s?.digest?.sha256 === 'string' && s.digest.sha256.toLowerCase() === target,
    );
    if (!hasSubject) continue;
    const workflow = stmt.predicate?.buildDefinition?.externalParameters?.workflow;
    const runner = stmt.predicate?.buildDefinition?.internalParameters?.github?.runner_environment;
    if (workflow?.repository !== CLI_WORKFLOW_REPO || workflow?.path !== CLI_WORKFLOW_PATH) continue;
    if (runner !== 'github-hosted') continue;
    if (typeof workflow.ref !== 'string') continue;
    refs.push(workflow.ref);
  }

  if (refs.length === 0 || refs.some((ref) => ref !== refs[0])) return null;
  if (expectedRef !== undefined && refs[0] !== expectedRef) return null;
  const match = CLI_RELEASE_REF.exec(refs[0]);
  if (!match) return null;
  if (compareVersions(match[1], minVersion) < 0) return null;
  return match[1];
}

export function sha256File(file) {
  if (!fs.statSync(file).isFile()) throw new Error('Expected a file at ' + file);
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function lookupCliAttestationAnonymous(
  file,
  { expectedRef, minVersion = FIRST_SELF_UPDATING_CLI, fetchJson = curlGetJson } = {},
) {
  let digest;
  try {
    digest = sha256File(file);
  } catch {
    return { ok: true, version: null };
  }
  const res = fetchJson(`https://api.github.com/repos/${CLI_REPO}/attestations/sha256:${digest}`);
  if (!res.ok) {
    if (res.kind === 'not-found') return { ok: true, version: null };
    return { ok: false, kind: res.kind, status: res.status };
  }
  const version = parseCliAttestations(res.data, digest, { expectedRef, minVersion });
  return { ok: true, version };
}

function apiErrorMessage(res) {
  if (res.kind === 'refused') {
    return `GitHub API refused the anonymous request (HTTP ${res.status}): try again later, or install gh and run gh auth login`;
  }
  if (res.status) {
    return `GitHub API request failed (HTTP ${res.status}): try again later, or install gh and run gh auth login`;
  }
  return 'GitHub API request failed: try again later, or install gh and run gh auth login';
}

const EVAL_FLAG = /^(--eval|--print)(=|$)|^-[a-z]*[ep]$/;
function isEntry(main, argv1, file, execArgv = []) {
  if (typeof main === 'boolean') return main;
  if (!argv1 || execArgv.some((flag) => EVAL_FLAG.test(flag))) return false;
  try {
    return fs.realpathSync(argv1) === fs.realpathSync(file);
  } catch {
    return false;
  }
}

if (isEntry(import.meta.main, process.argv[1], fileURLToPath(import.meta.url), process.execArgv)) {
  const [cmd, file, flag, ref] = process.argv.slice(2);
  if (cmd !== 'cli-attest' || !file || (flag !== undefined && (flag !== '--source-ref' || !ref))) {
    console.error('Usage: github.mjs cli-attest <file> [--source-ref <ref>]');
    process.exitCode = 1;
  } else {
    const expectedRef = flag === '--source-ref' ? ref : undefined;
    const res = lookupCliAttestationAnonymous(file, { expectedRef });
    if (!res.ok) {
      console.error(apiErrorMessage(res));
      process.exitCode = 2;
    } else if (!res.version) {
      if (expectedRef) {
        console.error(`${file} did not match a Surf CLI build attestation for ${expectedRef}`);
      }
      process.exitCode = 1;
    } else {
      console.log(res.version);
    }
  }
}
