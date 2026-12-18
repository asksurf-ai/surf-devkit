#!/usr/bin/env node
// Keep the v0.1.x version probe and the two skill directories in sync.
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, isMain } from './lib.mjs';

const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function readJson(root, rel, errors) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
  } catch (err) {
    errors.push(`${rel}: ${err.code === 'ENOENT' ? 'missing' : `invalid JSON (${err.message})`}`);
    return null;
  }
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

export function checkManifests(root) {
  const errors = [];
  const pkg = readJson(root, 'package.json', errors);
  const manifest = readJson(root, '.claude-plugin/plugin.json', errors);
  if (!pkg?.version || manifest?.version !== pkg.version || manifest?.name !== 'surf-devkit') {
    errors.push('The v0.1.x compatibility manifest must identify this Dev Kit version');
  }
  const skills = checkSkillsDir(root, path.join(root, 'skills'), errors);
  if (skills.sort().join(',') !== 'surf,surf-devkit') errors.push('Expected exactly surf and surf-devkit');
  return errors;
}

function main() {
  const root = path.resolve(process.argv[2] ?? REPO_ROOT);
  const errors = checkManifests(root);
  if (errors.length > 0) {
    console.error(`manifest check failed (${errors.length}):\n  ${errors.join('\n  ')}`);
    process.exitCode = 1;
  } else {
    console.log('manifest check passed');
  }
}

if (isMain(import.meta.url)) main();
