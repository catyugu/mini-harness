#!/usr/bin/env node
/**
 * Validate durable team content.
 *
 * Checks that notes follow the dated format, every skill has valid
 * frontmatter, and no Markdown under .agents leaks machine-specific facts.
 * Run from the repository root or any subdirectory.
 *
 * Usage:
 *   node .agents/skills/mini-harness-team/scripts/check-team.mjs
 */

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

function topLevel() {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    }).trim();
  } catch {
    return process.cwd();
  }
}

const ROOT = topLevel();
const AGENTS = join(ROOT, '.agents');
const errors = [];
const display = (path) => relative(ROOT, path).split('\\').join('/');

function walk(directory, suffix) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(path, suffix));
    else if (entry.isFile() && entry.name.endsWith(suffix)) files.push(path);
  }
  return files;
}

const notePattern = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
for (const file of walk(join(AGENTS, 'notes'), '.md')) {
  const name = file.split(/[\\/]/).pop();
  if (!notePattern.test(name)) {
    errors.push(`${display(file)}: note name must be yyyy-mm-dd-topic.md`);
  }
  const text = readFileSync(file, 'utf8');
  if (!text.startsWith('# Agent Note: ')) {
    errors.push(`${display(file)}: missing "# Agent Note: <title>" first line`);
  }
  if (!/^Status: \S+/m.test(text)) errors.push(`${display(file)}: missing Status line`);
  if (!/^Date: \d{4}-\d{2}-\d{2}$/m.test(text)) errors.push(`${display(file)}: missing Date line`);
}

for (const entry of readdirSync(join(AGENTS, 'skills'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const file = join(AGENTS, 'skills', entry.name, 'SKILL.md');
  if (!statSync(file, { throwIfNoEntry: false })) {
    errors.push(`skills/${entry.name}: missing SKILL.md`);
    continue;
  }
  const text = readFileSync(file, 'utf8');
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!frontmatter) {
    errors.push(`${display(file)}: missing frontmatter`);
    continue;
  }
  const name = /^name:\s*(.+)$/m.exec(frontmatter[1])?.[1]?.trim();
  const description = /^description:\s*(.+)$/m.exec(frontmatter[1])?.[1]?.trim();
  if (name !== entry.name) {
    errors.push(`${display(file)}: frontmatter name must be "${entry.name}"`);
  }
  if (!description) errors.push(`${display(file)}: frontmatter description is required`);
}

const leaks = [
  [/\b[A-Za-z]:\\/, 'Windows absolute path'],
  [/\/(?:home|Users)\/[A-Za-z0-9._-]+/, 'POSIX home path'],
  [/\b(?:127\.0\.0\.1|localhost)\b/, 'loopback address'],
  [/#token=|["'?&]token=/, 'access token'],
];
for (const file of walk(AGENTS, '.md')) {
  const text = readFileSync(file, 'utf8');
  for (const [pattern, label] of leaks) {
    if (pattern.test(text)) errors.push(`${display(file)}: ${label}`);
  }
}

if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log('team content ok');
