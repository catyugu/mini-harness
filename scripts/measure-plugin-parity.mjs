import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve, extname } from 'node:path';
import { tmpdir } from 'node:os';

const work = mkdtempSync(join(tmpdir(), 'harness-metrics-'));
try {
  const [pack] = JSON.parse(
    execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', work], {
      cwd: 'dist',
      encoding: 'utf8',
    }),
  );
  const { exports } = JSON.parse(readFileSync('dist/package.json', 'utf8'));
  const shell = dirname(resolve('dist', exports['./web-app/shell']));
  const manifestPath = join(dirname(resolve('dist', exports['./cordis'].browser)), 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const extensions = new Set([
    '.avif',
    '.css',
    '.gif',
    '.html',
    '.ico',
    '.jpeg',
    '.jpg',
    '.js',
    '.json',
    '.mjs',
    '.otf',
    '.png',
    '.svg',
    '.ttf',
    '.wasm',
    '.webmanifest',
    '.webp',
    '.woff',
    '.woff2',
  ]);
  const publicFiles = new Set(
    readdirSync(shell, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && extensions.has(extname(entry.name)))
      .map((entry) => join(entry.parentPath, entry.name)),
  );
  for (const chunk of Object.values(manifest)) {
    for (const file of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])])
      publicFiles.add(join(dirname(manifestPath), file));
  }
  console.log(
    'ARTIFACT_METRICS',
    JSON.stringify({
      compressedBytes: pack.size,
      unpackedBytes: pack.unpackedSize,
      installedExports: Object.keys(exports).length,
      publicFiles: publicFiles.size,
      publicBytes: [...publicFiles].reduce((sum, file) => sum + statSync(file).size, 0),
    }),
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
