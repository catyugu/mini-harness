import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

function reportStartupFailure(home: string, error: unknown): never {
  const path = join(home, 'server.log');
  if (existsSync(path)) {
    const log = readFileSync(path, 'utf8');
    const evidence = log.split(/\r?\n/).flatMap((line) => {
      if (/EADDRINUSE|HTTP port is already in use/.test(line)) return ['HTTP port collision'];
      if (/already running|instance lock|EEXIST/.test(line)) return ['Instance lock conflict'];
      if (/Required plugin.*inactive|Profile.*(?:failed|error)/i.test(line))
        return ['Profile initialization failed'];
      const kind = /\b(?:TypeError|RangeError|ReferenceError|SyntaxError|Error)\b/.exec(line)?.[0];
      const code = /\bE(?:ACCES|PERM|NOENT|CONNREFUSED|PIPE|INVAL|NOTDIR)\b/.exec(line)?.[0];
      return kind || code ? [[kind, code].filter(Boolean).join(' ')] : [];
    });
    console.error(
      'Detached child startup diagnostics (classified, credentials omitted):',
      [...new Set(evidence)].join('; ') || 'No recognized error in server.log',
    );
  } else {
    console.error('Detached child startup diagnostics: server.log not created');
  }
  throw error;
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

  assert.match(
    await run('--cwd', cwd, '--detached', '--port', '0').catch((error) => reportStartupFailure(home, error)),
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
  const refusal = await run('--cwd', cwd, '--port', '0').catch((error: Error) => error.message);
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
