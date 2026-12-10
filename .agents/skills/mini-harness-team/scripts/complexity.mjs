#!/usr/bin/env node
/**
 * Measure repository complexity for a maintenance change.
 *
 * The report is deliberately mechanical: file and line counts, package count,
 * public manifest surface, and dependency count. It does not judge quality.
 * Run from the repository root or any subdirectory.
 *
 * Usage:
 *   node .agents/skills/mini-harness-team/scripts/complexity.mjs
 *   node .agents/skills/mini-harness-team/scripts/complexity.mjs --json
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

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
const SOURCE_SUFFIXES = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);
const SKIP_DIRS = new Set([
  '.git',
  '.agents',
  '.mini-harness',
  'coverage',
  'dist',
  'node_modules',
  'playwright-report',
  'test-results',
  'vendor',
]);
const TEST_DIRS = new Set(['test', 'tests', 'test-results']);
const TEST_SUFFIXES = ['.test.ts', '.test.tsx', '.test.js', '.spec.ts', '.spec.tsx', '.spec.js'];

function git(...args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

function walk(directory, suffixes) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(path, suffixes));
      continue;
    }
    if (!entry.isFile()) continue;
    const suffix = entry.name.slice(entry.name.lastIndexOf('.'));
    if (suffixes.has(suffix)) files.push(path);
  }
  return files;
}

function countLines(path) {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  let nonBlank = 0;
  let code = 0;
  let inBlock = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    nonBlank += 1;
    if (inBlock) {
      if (line.includes('*/')) inBlock = false;
      continue;
    }
    if (line.startsWith('//')) continue;
    if (line.startsWith('/*')) {
      if (!line.includes('*/')) inBlock = true;
      continue;
    }
    code += 1;
  }
  return { nonBlank, code };
}

function isTest(relativePath) {
  const parts = relativePath.split(sep);
  if (parts.slice(0, -1).some((part) => TEST_DIRS.has(part))) return true;
  return TEST_SUFFIXES.some((suffix) => relativePath.endsWith(suffix));
}

function packageRoot(path) {
  let current = dirname(path);
  while (current !== ROOT) {
    try {
      if (statSync(join(current, 'package.json')).isFile()) {
        return relative(ROOT, current).split(sep).join('/');
      }
    } catch {
      // Not a package boundary; keep walking up.
    }
    current = dirname(current);
  }
  return 'packages';
}

function measure() {
  const totals = {
    production_files: 0,
    production_lines: 0,
    production_code_lines: 0,
    test_files: 0,
    test_lines: 0,
    docs_files: 0,
    docs_lines: 0,
    package_count: 0,
    manifest_export_entries: 0,
    dependency_count: 0,
    dev_dependency_count: 0,
    vendor_files: 0,
    vendor_lines: 0,
  };
  const perPackage = new Map();

  for (const path of walk(join(ROOT, 'packages'), SOURCE_SUFFIXES)) {
    const relativePath = relative(ROOT, path);
    const { nonBlank, code } = countLines(path);
    if (isTest(relativePath)) {
      totals.test_files += 1;
      totals.test_lines += nonBlank;
      continue;
    }
    totals.production_files += 1;
    totals.production_lines += nonBlank;
    totals.production_code_lines += code;
    const key = packageRoot(path);
    const bucket = perPackage.get(key) ?? { files: 0, lines: 0 };
    bucket.files += 1;
    bucket.lines += nonBlank;
    perPackage.set(key, bucket);
  }

  for (const path of walk(join(ROOT, 'docs'), new Set(['.md']))) {
    totals.docs_files += 1;
    totals.docs_lines += readFileSync(path, 'utf8').split(/\r?\n/).length;
  }

  for (const path of walk(join(ROOT, 'packages'), new Set(['.json']))) {
    if (!path.endsWith('package.json')) continue;
    totals.package_count += 1;
    try {
      const manifest = JSON.parse(readFileSync(path, 'utf8'));
      if (manifest.exports && typeof manifest.exports === 'object') {
        totals.manifest_export_entries += Object.keys(manifest.exports).length;
      }
    } catch {
      // A malformed manifest is a build failure, not a baseline failure.
    }
  }

  const rootManifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  totals.dependency_count = Object.keys(rootManifest.dependencies ?? {}).length;
  totals.dev_dependency_count = Object.keys(rootManifest.devDependencies ?? {}).length;

  for (const path of walk(join(ROOT, 'vendor'), SOURCE_SUFFIXES)) {
    totals.vendor_files += 1;
    totals.vendor_lines += countLines(path).nonBlank;
  }

  const topPackages = [...perPackage.entries()]
    .map(([path, value]) => ({ path, ...value }))
    .sort((a, b) => b.lines - a.lines || a.path.localeCompare(b.path))
    .slice(0, 15);

  return {
    generated_at: new Date().toISOString(),
    commit: git('rev-parse', '--short', 'HEAD'),
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    totals,
    top_packages: topPackages,
    count_notes: {
      production: 'packages/**/*.ts(x) (and js variants), excluding tests, dist, node_modules, and vendor',
      test: 'test and tests directories plus *.test.* and *.spec.*',
      docs: 'docs/**/*.md only; package READMEs are counted as package source',
      production_code_lines: 'non-blank lines that are not comment-only',
      manifest_export_entries: 'keys under each package.json exports map',
    },
  };
}

function render(report) {
  const rows = [
    ['Production files', report.totals.production_files],
    ['Production lines', report.totals.production_lines],
    ['Production code lines', report.totals.production_code_lines],
    ['Test files', report.totals.test_files],
    ['Test lines', report.totals.test_lines],
    ['Docs files', report.totals.docs_files],
    ['Docs lines', report.totals.docs_lines],
    ['Workspace packages', report.totals.package_count],
    ['Manifest export entries', report.totals.manifest_export_entries],
    ['Runtime dependencies', report.totals.dependency_count],
    ['Development dependencies', report.totals.dev_dependency_count],
    ['Vendored files', report.totals.vendor_files],
    ['Vendored lines', report.totals.vendor_lines],
  ];
  const lines = [
    `Commit \`${report.commit}\` on \`${report.branch}\``,
    '',
    '| Metric | Value |',
    '| --- | --- |',
    ...rows.map(([name, value]) => `| ${name} | ${value} |`),
    '',
    'Largest production packages:',
    '',
    '| Package | Files | Lines |',
    '| --- | --- | --- |',
    ...report.top_packages.map((item) => `| ${item.path} | ${item.files} | ${item.lines} |`),
  ];
  return lines.join('\n');
}

const report = measure();
console.log(process.argv.includes('--json') ? JSON.stringify(report, null, 2) : render(report));
