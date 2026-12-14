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
  write(root, 'skills/surf-app/SKILL.md', skill('surf-app'));
  write(root, '.claude-plugin/marketplace.json', JSON.stringify({ name: 'surf', owner: { name: 'Surf' }, plugins: [{ name: 'surf-devkit', source: './' }] }));
  write(root, '.claude-plugin/plugin.json', JSON.stringify({ name: 'surf-devkit', version: '0.1.0' }));
  write(root, '.agents/plugins/marketplace.json', JSON.stringify({ name: 'surf', plugins: [{ name: 'surf-devkit', source: { source: 'local', path: './plugins/codex' } }] }));
  write(root, 'plugins/codex/.codex-plugin/plugin.json', JSON.stringify({ name: 'surf-devkit', version: '0.1.0', skills: '../../skills/' }));
  return root;
}

test('accepts a complete layout', () => {
  assert.deepEqual(checkManifests(goodRepo()), []);
});

test('rejects broken layouts', () => {
  const mutations = {
    'skill name differs from its directory': (r) => write(r, 'skills/surf-app/SKILL.md', skill('surf-application')),
    'skill without description': (r) => write(r, 'skills/surf-app/SKILL.md', '---\nname: surf-app\n---\n'),
    'missing data skill': (r) => fs.rmSync(path.join(r, 'skills/surf'), { recursive: true }),
    'Claude marketplace without the plugin': (r) => write(r, '.claude-plugin/marketplace.json', JSON.stringify({ name: 'surf', owner: { name: 'Surf' }, plugins: [] })),
    'Claude plugin source outside the repo': (r) =>
      write(r, '.claude-plugin/marketplace.json', JSON.stringify({ name: 'surf', owner: { name: 'Surf' }, plugins: [{ name: 'surf-devkit', source: './../elsewhere' }] })),
    'Claude plugin from a remote source': (r) =>
      write(r, '.claude-plugin/marketplace.json', JSON.stringify({ name: 'surf', owner: { name: 'Surf' }, plugins: [{ name: 'surf-devkit', source: { source: 'github', repo: 'someone/fork' } }] })),
    'Codex plugin manifest missing': (r) => fs.rmSync(path.join(r, 'plugins/codex/.codex-plugin'), { recursive: true }),
    'Codex marketplace is not JSON': (r) => write(r, '.agents/plugins/marketplace.json', '{ nope'),
    'manifest version differs from package.json': (r) => write(r, '.claude-plugin/plugin.json', JSON.stringify({ name: 'surf-devkit', version: '0.0.9' })),
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    const root = goodRepo();
    mutate(root);
    assert.notDeepEqual(checkManifests(root), [], name);
  }
});

test('the repository manifests and skills are valid', (t) => {
  const missing = missingModule('claudeMarketplace') ?? missingModule('codexMarketplace') ?? missingModule('skills');
  if (missing) return t.skip(missing);
  assert.deepEqual(checkManifests(REPO_ROOT), []);
});
