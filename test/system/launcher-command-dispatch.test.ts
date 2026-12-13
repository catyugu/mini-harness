import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

async function unusedPort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing port');
  const port = address.port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

test('launcher dispatches a command before it consults the instance lock', { timeout: 90000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-command-dispatch-'));
  const home = join(root, 'home');
  const cwd = join(root, 'work');
  mkdirSync(home, { mode: 0o700 });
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
    await execute(process.execPath, [cli, 'stop'], { env, timeout: 30000 }).catch(() => {});
    rmSync(root, { recursive: true, force: true });
  });

  const port = await unusedPort();
  assert.match(
    await run('--cwd', cwd, '--detached', '--port', String(port)),
    /started independently \(PID \d+\)/,
  );

  await usageError(['nosuchprofile'], /Unknown Profile: nosuchprofile/);
  await usageError(['nosuchprofile', 'status'], /Unknown Profile: nosuchprofile/);

  // An informational command answers while the home is busy, whatever Profile name precedes it.
  const status = await run('web', 'status');
  // #174 appends the instance's openable address to this line, so only the identity is asserted here.
  assert.match(status, /^mini-harness is running \(Profile web, PID \d+\)(?: at \S+)?\n$/);
  const pid = /PID (\d+)/.exec(status)?.[1];
  assert.ok(pid);
  assert.equal(await runningPid(), pid);

  // The lock still refuses a second instance of the same home and names what holds it.
  const other = await unusedPort();
  const refusal = await run('--cwd', cwd, '--port', String(other)).catch((error: Error) => error.message);
  assert.match(refusal, new RegExp(`already running \\(Profile web, PID ${pid}\\)`));
  assert.ok(refusal.includes(home));
  assert.equal(await runningPid(), pid);

  // The documented stop command still stops the instance, with or without a Profile name.
  assert.match(await run('web', 'stop'), /^mini-harness stopped\n$/);
  await assert.rejects(run('status'), { code: 1 });

  assert.doesNotMatch(await run('--help'), /--detached/);
  assert.match(await run('web', '--help'), /--detached/);
  assert.match(await run('web', '--help'), /--port <number>/);
  assert.match(await run('headless', '--help'), /--prompt <text>/);
  await assert.rejects(run('headless', '--port', '3838'), /Unknown option/);
  await assert.rejects(run('headless', '--detached'), /Unknown option/);
  await assert.rejects(run('web', '--port', 'invalid'), /Invalid port/);
  await assert.rejects(run('status'), { code: 1 });
});
