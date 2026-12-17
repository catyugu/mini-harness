import { readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

/** Discover Node suites across test/ and feature-owned tests on every OS; never ship them. */
function discover(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return discover(path);
    return entry.isFile() && entry.name.endsWith('.test.js') ? [path] : [];
  });
}
const tests = [...discover('dist/test'), ...discover('dist/packages')].sort();
if (!tests.length) throw new Error('No Node tests found');
// Every suite owns an isolated application home and port, so the runner process is the only
// shared resource. Four files is the reviewed ceiling: higher values looked faster locally but
// made Windows CI and small machines less predictable.
const concurrency = '4';
// Browser unit suites still run under Node, but exercise the real browser export condition.
for (const browser of [false, true]) {
  const files = tests.filter((path) => path.endsWith('.browser.test.js') === browser);
  if (!files.length) continue;
  const result = spawnSync(
    process.execPath,
    [...(browser ? ['--conditions=browser'] : []), '--test', '--test-concurrency=' + concurrency, ...files],
    {
      // Test homes require physical paths. macOS exposes /private/var through the /var symlink.
      env: { ...process.env, TMPDIR: realpathSync.native(tmpdir()) },
      stdio: 'inherit',
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
