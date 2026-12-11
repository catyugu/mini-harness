#!/usr/bin/env node
/**
 * Measure client browser source size for the UI composition reduction program.
 *
 * The metric is deliberately narrow: tracked TypeScript, TSX and CSS under
 * each client package's `src/`, excluding tests, vendored files and type
 * declarations. It exists so a stage gate can compare the same thing before
 * and after a change instead of estimating.
 *
 * Usage:
 *   node .agents/skills/mini-harness-team/scripts/client-source.mjs
 *   node .agents/skills/mini-harness-team/scripts/client-source.mjs --json
 *   node .agents/skills/mini-harness-team/scripts/client-source.mjs --max 573.2
 *
 * `--max` fails when the total exceeds the given decimal kilobytes, so a stage
 * gate can be a single command.
 */

import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE_SUFFIXES = ['.ts', '.tsx', '.css'];
const SKIP_SEGMENTS = new Set(['test', 'tests', 'vendor']);
const SKIP_SUFFIXES = ['.d.ts', '.spec.ts', '.spec.tsx', '.test.ts', '.test.tsx'];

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

function trackedClientSources(root) {
  const output = execFileSync('git', ['ls-files', '--', 'packages/client'], {
    cwd: root,
    encoding: 'utf8',
  });
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((path) => {
      if (!path.includes('/src/')) return false;
      if (SKIP_SUFFIXES.some((suffix) => path.endsWith(suffix))) return false;
      if (!SOURCE_SUFFIXES.some((suffix) => path.endsWith(suffix))) return false;
      return !path.split('/').some((segment) => SKIP_SEGMENTS.has(segment));
    });
}

function measure() {
  const root = topLevel();
  const paths = trackedClientSources(root);
  const packages = new Map();
  let bytes = 0;
  for (const path of paths) {
    const size = statSync(join(root, path)).size;
    bytes += size;
    const name = path.split('/')[2] ?? 'client';
    const bucket = packages.get(name) ?? { files: 0, bytes: 0 };
    bucket.files += 1;
    bucket.bytes += size;
    packages.set(name, bucket);
  }
  const table = [...packages.entries()]
    .map(([name, value]) => ({ package: name, files: value.files, bytes: value.bytes }))
    .sort((a, b) => b.bytes - a.bytes || a.package.localeCompare(b.package));
  return {
    files: paths.length,
    bytes,
    kilobytes: Number((bytes / 1000).toFixed(1)),
    packages: table,
  };
}

const report = measure();
const maxIndex = process.argv.indexOf('--max');
const limit = maxIndex === -1 ? null : Number(process.argv[maxIndex + 1]);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ ...report, limit }, null, 2));
} else {
  const rows = report.packages.map(
    (item) => `| ${item.package} | ${item.files} | ${(item.bytes / 1000).toFixed(1)} |`,
  );
  console.log(
    [
      `Client browser source: ${report.files} files, ${report.kilobytes} KB`,
      '',
      '| Package | Files | KB |',
      '| --- | --- | --- |',
      ...rows,
    ].join('\n'),
  );
}

if (limit !== null) {
  if (!Number.isFinite(limit)) {
    console.error('--max needs a number');
    process.exit(2);
  }
  if (report.kilobytes > limit) {
    console.error(`client source ${report.kilobytes} KB exceeds budget ${limit} KB`);
    process.exit(1);
  }
  console.log(`within budget ${limit} KB`);
}
