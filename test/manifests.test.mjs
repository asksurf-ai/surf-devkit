// scripts/check-manifests.mjs on fixture repositories, plus the real one when present.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { checkManifests } from '../scripts/check-manifests.mjs';
import { REPO_ROOT, makeTempDir, missingModule } from '../scripts/lib.mjs';
import { write } from './helpers.mjs';

const dirs = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const skill = (name, description = `Use ${name}.`) => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;

function goodRepo() {
  const root = makeTempDir('surf-devkit-manifests');
  dirs.push(root);
  write(root, 'package.json', JSON.stringify({ name: 'surf-devkit', version: '0.1.0' }));
  write(root, 'skills/surf/SKILL.md', skill('surf'));
  write(root, 'skills/surf-devkit/SKILL.md', skill('surf-devkit'));
  write(root, '.claude-plugin/plugin.json', JSON.stringify({ name: 'surf-devkit', version: '0.1.0' }));
  return root;
}

test('accepts a complete layout', () => {
  assert.deepEqual(checkManifests(goodRepo()), []);
});

test('rejects broken layouts', () => {
  const mutations = {
    'skill name differs from its directory': (r) => write(r, 'skills/surf-devkit/SKILL.md', skill('surf-devkitlication')),
    'skill without description': (r) => write(r, 'skills/surf-devkit/SKILL.md', '---\nname: surf-devkit\n---\n'),
    'missing data skill': (r) => fs.rmSync(path.join(r, 'skills/surf'), { recursive: true }),
    'missing version probe': (r) => fs.unlinkSync(path.join(r, '.claude-plugin/plugin.json')),
    'extra skill': (r) => write(r, 'skills/other/SKILL.md', skill('other')),
    'manifest version differs from package.json': (r) => write(r, '.claude-plugin/plugin.json', JSON.stringify({ name: 'surf-devkit', version: '0.0.9' })),
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    const root = goodRepo();
    mutate(root);
    assert.notDeepEqual(checkManifests(root), [], name);
  }
});

test('the repository manifests and skills are valid', (t) => {
  const missing = missingModule('skills');
  if (missing) return t.skip(missing);
  assert.deepEqual(checkManifests(REPO_ROOT), []);
});
