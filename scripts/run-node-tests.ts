import { globSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

/** Discover Node suites across test/ and feature-owned tests on every OS; never ship them. */
const tests = globSync('dist/{test,packages}/**/*.test.js').sort();
if (!tests.length) throw new Error('No Node tests found');
// Every suite owns an isolated application home and port, so the runner process is the only
// shared resource. Four files is the reviewed ceiling: higher values looked faster locally but
// made Windows CI and small machines less predictable.
const concurrency = '4';
const env = { ...process.env, TMPDIR: realpathSync.native(tmpdir()) };
function run(args: string[]) {
  const result = spawnSync(process.execPath, args, { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// Temporary verification of the fixture-only change on the original hosted platform.
const verifiesWindows =
  process.env.GITHUB_ACTIONS === 'true' &&
  process.platform === 'win32' &&
  ['22', '24'].includes(process.versions.node.split('.')[0]!);
if (verifiesWindows) {
  console.log('Installation fixture verification on Windows / ' + process.version);
  for (let i = 1; i <= 10; i++) {
    console.log('Directed installation run ' + i + '/10');
    run([
      '--test',
      '--test-name-pattern=Profile npm dependencies resolve ordinary modules and browser build output',
      'dist/test/plugins/installation.test.js',
    ]);
  }
}

for (let i = 1; i <= (verifiesWindows ? 3 : 1); i++) {
  if (verifiesWindows) console.log('Original four-file concurrency run ' + i + '/3');
  // Browser unit suites still run under Node, but exercise the real browser export condition.
  for (const browser of [false, true]) {
    const files = tests.filter((path) => path.endsWith('.browser.test.js') === browser);
    if (!files.length) continue;
    run([
      ...(browser ? ['--conditions=browser'] : []),
      '--test',
      '--test-concurrency=' + concurrency,
      ...files,
    ]);
  }
}
