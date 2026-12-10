import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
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
// shared resource. Use most cores up to eight, and fewer on small CI machines that would
// otherwise oversubscribe the machine and turn scheduling delay into test timeouts.
const concurrency = String(Math.max(2, Math.min(8, availableParallelism() - 1)));
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=' + concurrency, ...tests], {
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
