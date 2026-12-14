#!/usr/bin/env node
// Checks the agent install surfaces:
// - Claude Code: .claude-plugin/marketplace.json lists the surf-devkit plugin.
// - Codex: .agents/plugins/marketplace.json lists a plugin with .codex-plugin/plugin.json.
// - Cursor and other agents (`npx skills add`): skills/<name>/SKILL.md.
// Every plugin must resolve to a directory inside the repository that ships skills,
// and every SKILL.md needs front matter whose name matches its directory.
//
//   node scripts/check-manifests.mjs [repo-root]

import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, isMain, requireModules } from './lib.mjs';

const PLUGIN_NAME = 'surf-devkit';
const REQUIRED_SKILLS = ['surf']; // the data skill; the app skill is checked by count below
const MIN_SKILLS = 2;
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function readJson(root, rel, errors) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
  } catch (err) {
    errors.push(`${rel}: ${err.code === 'ENOENT' ? 'missing' : `invalid JSON (${err.message})`}`);
    return null;
  }
}

// Resolves a marketplace "source" to a directory inside root, or records an error.
function resolveSource(root, rel, source, errors) {
  const p = typeof source === 'string' ? source : source?.path;
  if (typeof p !== 'string' || !p.startsWith('./')) {
    errors.push(`${rel}: plugin source must be a relative "./" path in this repository (got ${JSON.stringify(source)})`);
    return null;
  }
  const abs = path.resolve(root, p);
  const back = path.relative(root, abs);
  if (back.startsWith('..') || path.isAbsolute(back)) {
    errors.push(`${rel}: plugin source ${p} leaves the repository`);
    return null;
  }
  if (!fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory()) {
    errors.push(`${rel}: plugin source ${p} is not a directory`);
    return null;
  }
  return abs;
}

// Parses the YAML front matter fields this check needs (single-line scalars).
export function parseFrontMatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (kv) fields[kv[1]] = kv[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return fields;
}

function checkSkillsDir(root, skillsDir, errors) {
  const rel = path.relative(root, skillsDir) || '.';
  const names = [];
  if (!fs.statSync(skillsDir, { throwIfNoEntry: false })?.isDirectory()) {
    errors.push(`${rel}: skills directory missing`);
    return names;
  }
  for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillRel = path.join(rel, entry.name, 'SKILL.md');
    const file = path.join(skillsDir, entry.name, 'SKILL.md');
    if (!fs.existsSync(file)) {
      errors.push(`${skillRel}: missing`);
      continue;
    }
    const fm = parseFrontMatter(fs.readFileSync(file, 'utf8'));
    if (!fm) {
      errors.push(`${skillRel}: no front matter`);
      continue;
    }
    if (fm.name !== entry.name) errors.push(`${skillRel}: name "${fm.name}" must equal the directory name "${entry.name}"`);
    if (!NAME_RE.test(entry.name) || entry.name.length > 64) errors.push(`${skillRel}: name must be lowercase-hyphenated, 64 characters at most`);
    if (!fm.description) errors.push(`${skillRel}: description missing`);
    else if (fm.description.length > 1024) errors.push(`${skillRel}: description longer than 1024 characters`);
    names.push(entry.name);
  }
  return names;
}

// A plugin's skills: the "skills" path from its manifest when given, else ./skills.
function pluginSkillsDir(pluginDir, manifest) {
  const declared = typeof manifest?.skills === 'string' ? manifest.skills : './skills';
  return path.resolve(pluginDir, declared);
}

function checkVersion(rel, manifest, expected, errors) {
  if (manifest?.version !== undefined && manifest.version !== expected) {
    errors.push(`${rel}: version ${manifest.version} differs from package.json ${expected}`);
  }
}

export function checkManifests(root) {
  const errors = [];
  const pkg = readJson(root, 'package.json', errors);
  const version = pkg?.version;

  // Shared skills for `npx skills add` (Cursor and others).
  const skills = checkSkillsDir(root, path.join(root, 'skills'), errors);
  for (const name of REQUIRED_SKILLS) if (!skills.includes(name)) errors.push(`skills/${name}/SKILL.md: required skill missing`);
  if (skills.length < MIN_SKILLS) errors.push(`skills/: expected at least ${MIN_SKILLS} skills (data + app), found ${skills.length}`);

  // Claude Code.
  const claudeRel = '.claude-plugin/marketplace.json';
  const claude = readJson(root, claudeRel, errors);
  if (claude) {
    if (!claude.name || !NAME_RE.test(claude.name)) errors.push(`${claudeRel}: "name" must be lowercase-hyphenated`);
    if (!claude.owner?.name) errors.push(`${claudeRel}: "owner.name" is required`);
    const entry = Array.isArray(claude.plugins) ? claude.plugins.find((p) => p?.name === PLUGIN_NAME) : null;
    if (!entry) errors.push(`${claudeRel}: no plugin named ${PLUGIN_NAME}`);
    const dir = entry && resolveSource(root, claudeRel, entry.source, errors);
    if (dir) {
      const manifestRel = path.relative(root, path.join(dir, '.claude-plugin', 'plugin.json'));
      const manifest = fs.existsSync(path.join(root, manifestRel)) ? readJson(root, manifestRel, errors) : null;
      if (manifest && manifest.name !== PLUGIN_NAME) errors.push(`${manifestRel}: name must be ${PLUGIN_NAME}`);
      checkVersion(manifestRel, manifest, version, errors);
      checkVersion(`${claudeRel} (${PLUGIN_NAME})`, entry, version, errors);
      if (checkSkillsDir(root, pluginSkillsDir(dir, manifest), errors).length === 0) errors.push(`${claudeRel}: plugin ${PLUGIN_NAME} ships no skills`);
    }
  }

  // Codex.
  const codexRel = '.agents/plugins/marketplace.json';
  const codex = readJson(root, codexRel, errors);
  if (codex) {
    if (!codex.name) errors.push(`${codexRel}: "name" is required`);
    const entry = Array.isArray(codex.plugins) ? codex.plugins.find((p) => p?.name === PLUGIN_NAME) : null;
    if (!entry) errors.push(`${codexRel}: no plugin named ${PLUGIN_NAME}`);
    const dir = entry && resolveSource(root, codexRel, entry.source, errors);
    if (dir) {
      const manifestRel = path.relative(root, path.join(dir, '.codex-plugin', 'plugin.json'));
      const manifest = readJson(root, manifestRel, errors);
      if (manifest && manifest.name !== PLUGIN_NAME) errors.push(`${manifestRel}: name must be ${PLUGIN_NAME}`);
      checkVersion(manifestRel, manifest, version, errors);
      if (checkSkillsDir(root, pluginSkillsDir(dir, manifest), errors).length === 0) errors.push(`${codexRel}: plugin ${PLUGIN_NAME} ships no skills`);
    }
  }
  return [...new Set(errors)];
}

function main() {
  const root = path.resolve(process.argv[2] ?? REPO_ROOT);
  const present = ['skills', '.claude-plugin', '.agents/plugins'].some((p) => fs.existsSync(path.join(root, p)));
  if (!present && !requireModules) {
    console.log('SKIP manifests: skills and plugin manifests are not in this checkout yet');
    return;
  }
  const errors = checkManifests(root);
  if (errors.length > 0) {
    console.error(`manifest check failed (${errors.length}):\n  ${errors.join('\n  ')}`);
    process.exitCode = 1;
  } else {
    console.log('manifest check passed');
  }
}

if (isMain(import.meta.url)) main();
