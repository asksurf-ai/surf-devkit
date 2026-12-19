import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { curlGetJson, lookupCliAttestationAnonymous, parseCliAttestations } from '../bin/github.mjs';
import { collectNotes } from '../bin/surf-devkit-update.mjs';
import { makeTempDir } from '../scripts/lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL_SH_SHA256 = '9cb0a98ac83f7af973a459e5d627d72cf3cb2494c3c74140955430e81d38df12';
const DARWIN_ARM64_SHA256 = '97bf92da21088ab14d401c76421fe336ca13042a7a122c5ce9190598fe6381c3';

const installFixture = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'test/fixtures/surf-cli-install.sh-attestations.json'), 'utf8'),
);
const binaryFixture = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'test/fixtures/surf-cli-darwin-arm64-attestations.json'), 'utf8'),
);

function cloneFixture(base = installFixture) {
  return structuredClone(base);
}

function decodeStatement(entry) {
  return JSON.parse(Buffer.from(entry.bundle.dsseEnvelope.payload, 'base64').toString('utf8'));
}

function encodeStatement(entry, stmt) {
  entry.bundle.dsseEnvelope.payload = Buffer.from(JSON.stringify(stmt)).toString('base64');
}

function mutateProvenance(mutator, base = installFixture) {
  const copy = cloneFixture(base);
  const prov = copy.attestations.find(
    (entry) => decodeStatement(entry).predicateType === 'https://slsa.dev/provenance/v1',
  );
  assert.ok(prov, 'fixture must contain a SLSA provenance v1 attestation');
  const stmt = decodeStatement(prov);
  mutator(stmt, copy, prov);
  encodeStatement(prov, stmt);
  return copy;
}

test('SLSA provenance parser accepts real install.sh and binary fixtures', () => {
  assert.equal(parseCliAttestations(installFixture, INSTALL_SH_SHA256), '1.0.12');
  assert.equal(
    parseCliAttestations(installFixture, INSTALL_SH_SHA256, { expectedRef: 'refs/tags/v1.0.12' }),
    '1.0.12',
  );
  assert.equal(parseCliAttestations(binaryFixture, DARWIN_ARM64_SHA256), '1.0.12');
  // Uppercase hex digest input is normalized.
  assert.equal(parseCliAttestations(binaryFixture, DARWIN_ARM64_SHA256.toUpperCase()), '1.0.12');
});

test('SLSA provenance parser rejects every required mutation', () => {
  const cases = [
    [
      'wrong repo',
      mutateProvenance((stmt) => {
        stmt.predicate.buildDefinition.externalParameters.workflow.repository = 'https://github.com/other/surf-cli';
      }),
    ],
    [
      'wrong path',
      mutateProvenance((stmt) => {
        stmt.predicate.buildDefinition.externalParameters.workflow.path = '.github/workflows/ci.yml';
      }),
    ],
    [
      'self-hosted runner',
      mutateProvenance((stmt) => {
        stmt.predicate.buildDefinition.internalParameters.github.runner_environment = 'self-hosted';
      }),
    ],
    [
      'mismatched subject digest',
      mutateProvenance((stmt) => {
        for (const s of stmt.subject) s.digest.sha256 = '0'.repeat(64);
      }),
    ],
    [
      'two provenance refs that disagree',
      (() => {
        const copy = cloneFixture();
        const prov = copy.attestations.find(
          (entry) => decodeStatement(entry).predicateType === 'https://slsa.dev/provenance/v1',
        );
        const second = structuredClone(prov);
        const stmt = decodeStatement(second);
        stmt.predicate.buildDefinition.externalParameters.workflow.ref = 'refs/tags/v1.0.13';
        encodeStatement(second, stmt);
        copy.attestations.push(second);
        return copy;
      })(),
    ],
    [
      'two provenance refs where one is a branch',
      (() => {
        const copy = cloneFixture();
        const prov = copy.attestations.find(
          (entry) => decodeStatement(entry).predicateType === 'https://slsa.dev/provenance/v1',
        );
        const second = structuredClone(prov);
        const stmt = decodeStatement(second);
        stmt.predicate.buildDefinition.externalParameters.workflow.ref = 'refs/heads/main';
        encodeStatement(second, stmt);
        copy.attestations.push(second);
        return copy;
      })(),
    ],
    [
      'version below 1.0.12',
      mutateProvenance((stmt) => {
        stmt.predicate.buildDefinition.externalParameters.workflow.ref = 'refs/tags/v1.0.11';
      }),
    ],
    ['empty attestations list', { attestations: [] }],
    ['malformed JSON string', '{not valid json'],
    [
      'only release-type attestation',
      {
        attestations: cloneFixture().attestations.filter(
          (entry) => decodeStatement(entry).predicateType === 'https://in-toto.io/attestation/release/v0.2',
        ),
      },
    ],
    [
      'wrong payloadType with valid SLSA statement',
      (() => {
        const copy = cloneFixture();
        for (const entry of copy.attestations) entry.bundle.dsseEnvelope.payloadType = 'application/json';
        return copy;
      })(),
    ],
    [
      'wrong statement _type with valid SLSA predicate',
      mutateProvenance((stmt) => {
        stmt._type = 'https://in-toto.io/Statement/v0.1';
      }),
    ],
    [
      'wrong predicateType keeping full SLSA predicate and subject',
      mutateProvenance((stmt) => {
        stmt.predicateType = 'https://example.invalid/provenance/v1';
      }),
    ],
  ];

  for (const [name, payload] of cases) {
    assert.equal(parseCliAttestations(payload, INSTALL_SH_SHA256), null, name);
  }
});

test('SLSA provenance parser for install.sh rejects any ref other than expectedRef', () => {
  assert.equal(
    parseCliAttestations(installFixture, INSTALL_SH_SHA256, { expectedRef: 'refs/tags/v1.0.13' }),
    null,
  );
  const v1013 = mutateProvenance((stmt) => {
    stmt.predicate.buildDefinition.externalParameters.workflow.ref = 'refs/tags/v1.0.13';
  });
  assert.equal(parseCliAttestations(v1013, INSTALL_SH_SHA256), '1.0.13');
  assert.equal(parseCliAttestations(v1013, INSTALL_SH_SHA256, { expectedRef: 'refs/tags/v1.0.12' }), null);
});

test('lookupCliAttestationAnonymous distinguishes 404 unattested from API refusal', (t) => {
  const dir = makeTempDir('kit-attest-lookup');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'surf');
  fs.writeFileSync(file, 'not a real binary\n');

  assert.deepEqual(
    lookupCliAttestationAnonymous(file, { fetchJson: () => ({ ok: false, kind: 'not-found', status: 404 }) }),
    { ok: true, version: null },
  );
  assert.deepEqual(
    lookupCliAttestationAnonymous(file, { fetchJson: () => ({ ok: false, kind: 'refused', status: 403 }) }),
    { ok: false, kind: 'refused', status: 403 },
  );
  assert.deepEqual(
    lookupCliAttestationAnonymous(file, { fetchJson: () => ({ ok: false, kind: 'network' }) }),
    { ok: false, kind: 'network', status: undefined },
  );
});

test('curlGetJson refuses hosts other than https://api.github.com', () => {
  assert.throws(() => curlGetJson('https://example.com/repos/asksurf-ai/surf-devkit/releases/latest'), /Disallowed host/);
  assert.throws(() => curlGetJson('http://api.github.com/repos/asksurf-ai/surf-devkit/releases/latest'), /Disallowed host/);
});

test('collectNotes forwards all three sources, dedupes, caps at 5, truncates at 300 on whole characters, and shortens HOME only at path boundaries', () => {
  const home = '/Users/fake-home';
  const bakHome = `${home}.bak`;
  const longNote = 'Long note: ' + 'x'.repeat(320);
  const report = {
    notes: [
      `Skipped ${home}/.claude/skills. Recorded directory moved.`,
      `Keep ${bakHome}/.claude/skills and /Volumes/Backup${home}/.claude/skills untouched.`,
    ],
    dirs: [
      { note: `Skipped ${home}/.claude/skills. Recorded directory moved.` }, // duplicate of report.notes[0]
      { note: 'Kept your edited surf-devkit at v0.2.1.' },
      { note: longNote },
    ],
    plugins: {
      claude: { status: 'retained', note: `Cannot migrate to ${home}/.claude/skills.` },
      codex: { status: 'pending', note: `Pending migration at ${home}/.agents/skills.` },
      ignored: { status: 'migrated', note: 'Should not be forwarded.' },
      absent: { status: 'absent', note: 'Also not forwarded.' },
    },
  };

  const notes = collectNotes(report, home);
  assert.equal(notes.length, 5);
  assert.equal(notes[0], 'Skipped ~/.claude/skills. Recorded directory moved.');
  assert.equal(notes[1], `Keep ${bakHome}/.claude/skills and /Volumes/Backup${home}/.claude/skills untouched.`);
  assert.equal(notes[2], 'Kept your edited surf-devkit at v0.2.1.');
  assert.equal(notes[3].length, 300);
  assert.ok(notes[3].endsWith('…'));
  assert.equal(notes[3].isWellFormed(), true);
  assert.equal(notes[4], 'Cannot migrate to ~/.claude/skills.');

  // R3: only a path inside HOME, or HOME ending the note, is shortened. HOME followed by a space or a
  // period could be a sibling folder ("/Users/fake-home Work"), so it stays as written.
  const boundary = collectNotes({
    notes: [
      `Skipped ${home}. Overlaps.`,
      `Skipped ${home} Work/.claude/skills.`,
      bakHome,
      `Skipped ${home}-other/.claude/skills.`,
      `Skipped ${home}/backup${home}/.claude/skills.`,
    ],
  }, home);
  assert.deepEqual(boundary, [
    `Skipped ${home}. Overlaps.`,
    `Skipped ${home} Work/.claude/skills.`,
    bakHome,
    `Skipped ${home}-other/.claude/skills.`,
    `Skipped ~/backup${home}/.claude/skills.`,
  ]);
  assert.deepEqual(collectNotes({ notes: [`Overlaps ${home}`] }, home), ['Overlaps ~']);

  // S8: truncation never splits a surrogate pair (e.g. emoji at UTF-16 index 298).
  const emojiAtBoundary = 'b'.repeat(298) + '📦' + 'c'.repeat(10);
  const emojiBeforeBoundary = 'b'.repeat(297) + '📦' + 'c'.repeat(10);
  const truncated = collectNotes({ notes: [emojiAtBoundary, emojiBeforeBoundary] }, home);
  assert.equal(truncated[0], 'b'.repeat(298) + '…');
  assert.equal(truncated[0].length, 299);
  assert.equal(truncated[0].isWellFormed(), true);
  assert.equal(truncated[1], 'b'.repeat(297) + '📦…');
  assert.equal(truncated[1].length, 300);
  assert.equal(truncated[1].isWellFormed(), true);

  // Sixth unique note (codex pending) was capped out; verify pending works when under the cap.
  const pendingOnly = collectNotes({ plugins: { codex: report.plugins.codex, ignored: report.plugins.ignored } }, home);
  assert.deepEqual(pendingOnly, ['Pending migration at ~/.agents/skills.']);
  assert.deepEqual(collectNotes({ notes: [], dirs: [{}], plugins: { claude: { status: 'absent' } } }, home), []);
});
