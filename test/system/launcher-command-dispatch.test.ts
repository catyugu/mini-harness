import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { withStartupDiagnostics } from '../support/profile.ts';

const execute = promisify(execFile);

test('launcher dispatches a command before it consults the instance lock', { timeout: 90000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-command-dispatch-'));
  const home = join(root, 'home');
  const cwd = join(root, 'work');
  mkdirSync(cwd);
  const cli = resolve('dist/bin/mini-harness.js');
  const env = { ...process.env, MINI_HARNESS_HOME: home };
  const run = async (...args: string[]) =>
    (await execute(process.execPath, [cli, ...args], { env, timeout: 30000 })).stdout;
  // A configuration mistake must reach the user instead of the running instance's state error.
  const usageError = (args: string[], pattern: RegExp) =>
    assert.rejects(run(...args), (error: Error) => {
      assert.match(error.message, pattern);
      assert.doesNotMatch(error.message, /already running or starting/);
      return true;
    });
  const runningPid = async () => /PID (\d+)/.exec(await run('status'))?.[1];
  t.after(async () => {
    await run('stop');
    rmSync(root, { recursive: true, force: true });
  });

  assert.equal(await run(), await run('--help'));
  assert.doesNotMatch(await run('--help'), /--detached/);
  assert.match(await run('web', '--help'), /--port <number>/);
  assert.match(await run('headless', '--help'), /--prompt <text>/);
  assert.match(await run('web', '--dump-config'), /core:web-server/);
  assert.match(await run('headless', '--dump-default-config'), /id: headless/);
  assert.match(await run('stop'), /not running/);
  await assert.rejects(run('status'), { code: 1 });
  await usageError(['--port', '0'], /explicit Profile/);
  await usageError(['--profile', 'web'], /explicit Profile/);
  await usageError(['plugin', '--profile', 'web', 'list'], /explicit Profile/);
  assert.equal(existsSync(home), false);

  assert.match(
    await withStartupDiagnostics(home, () => run('web', '--cwd', cwd, '--detached', '--port', '0')),
    /started independently \(PID \d+\)/,
  );

  await usageError(['nosuchprofile'], /Unknown Profile: nosuchprofile/);
  await usageError(['nosuchprofile', 'status'], /Unknown Profile: nosuchprofile/);

  // Inspection does not activate another runtime or touch the running process.
  const status = await run('status');
  const credential = readFileSync(join(home, 'instance-control.json'), 'utf8');
  const file = join(home, 'profiles', 'web', 'cordis.patch.yml');
  const before = readFileSync(file, 'utf8');
  assert.match(await run('web', '--help'), /--detached/);
  assert.match(await run('headless', '--help'), /--prompt <text>/);
  assert.match(await run('web', '--dump-config'), /core:web-server/);
  assert.match(await run('headless', '--dump-default-config'), /id: headless/);
  const custom = join(home, 'profiles', 'custom');
  mkdirSync(custom);
  writeFileSync(join(custom, 'package.json'), JSON.stringify({ miniHarness: { profile: { bundles: [] } } }));
  assert.match(await run('custom', '--help'), /mini-harness custom/);
  assert.equal(existsSync(join(custom, 'node_modules')), false);
  assert.equal(existsSync(join(home, 'profiles', 'headless')), false);
  await usageError(['web', 'status'], /Unexpected argument/);
  await usageError(['web', 'stop'], /Unexpected argument/);
  await usageError(['web', '--dump-config', '--dump-default-config'], /one dump mode/);
  await usageError(['web', '--dump-config', '--port', '0'], /Conflicting dump/);
  await usageError(['web', '--from-default-profile', 'web', '--help'], /Cannot combine help/);
  await assert.rejects(run('headless', '--port', '3838'), /Unknown option/);
  await assert.rejects(run('headless', '--detached'), /Unknown option/);
  await assert.rejects(run('web', '--port', 'invalid'), /Invalid port/);
  await assert.rejects(run('web', '--port', ''), /Invalid port/);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(readFileSync(join(home, 'instance-control.json'), 'utf8'), credential);
  assert.equal(await run('status'), status);
  // #174 appends the instance's openable address to this line, so only the identity is asserted here.
  assert.match(status, /^mini-harness is running \(Profile web, PID \d+\)(?: at \S+)?\n$/);
  const pid = /PID (\d+)/.exec(status)?.[1];
  assert.ok(pid);
  assert.equal(await runningPid(), pid);

  // The lock still refuses a second instance of the same home and names what holds it.
  const refusal = await run('web', '--cwd', cwd, '--port', '0').catch((error: Error) => error.message);
  assert.match(refusal, new RegExp(`already running \\(Profile web, PID ${pid}\\)`));
  assert.ok(refusal.includes(home));
  assert.equal(await runningPid(), pid);

  await assert.rejects(run('headless', '--prompt', 'Busy'), /already running/);
  assert.match(await run('stop'), /^mini-harness stopped\n$/);
  await assert.rejects(run('status'), { code: 1 });
});
