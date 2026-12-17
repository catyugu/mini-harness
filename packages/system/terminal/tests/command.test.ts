import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { ProcessCommand } from '@mini-harness/process';
import { startTestProfile } from '../../../../test/support/profile.ts';
import { createFixturePaths } from '../../../../test/support/mock-provider.ts';
import { createShellRunner } from '../src/server/command.ts';
import { decodeOutput } from '../src/server/encoding.ts';
import { Readable } from 'node:stream';
import { dangerousCommand } from '../src/server/risk.ts';
import { TerminalOutput } from '../src/server/terminal-output.ts';
import { psreadline } from './fixtures/psreadline.ts';
import { readFile, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ShellDialect } from '../src/index.ts';

const node = (code: string): ProcessCommand => ({
  file: process.execPath,
  args: ['-e', code],
  cwd: process.cwd(),
});

async function processExecution(t: TestContext) {
  const { root, paths } = createFixturePaths('http://127.0.0.1:1/v1');
  const app = await startTestProfile(paths, 'process', [
    { id: 'process', name: '@catyugu/mini-harness/native-process' },
  ]);
  t.after(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  return app.ctx.harnessProcess;
}

test('shell reports cancellation and timeouts', { timeout: 30000 }, async (t) => {
  const execution = await processExecution(t);
  const runShellCommand = createShellRunner(64000, 'utf-8');
  const long =
    'require("node:child_process").spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"inherit"}).unref(); ' +
    'setTimeout(() => {}, 20000)';
  const ready = 'console.log("ready:0123456789"); process.stderr.write("diagnostic"); ';
  const controller = new AbortController();
  const cancelled = await createShellRunner(8, 'utf-8')(
    execution,
    node(ready + long),
    60000,
    controller.signal,
    () => controller.abort(),
  );
  assert.equal(cancelled.reason, 'cancelled');
  assert.equal(cancelled.failure, undefined);
  assert.equal(cancelled.stdout, 'ready:01');
  assert.ok(cancelled.stdoutOverflow);
  t.after(() => rm(dirname(cancelled.stdoutOverflow!), { recursive: true, force: true }));
  assert.match(await readFile(cancelled.stdoutOverflow, 'utf8'), /23456789/);
  const timed = await runShellCommand(execution, node(ready + long), 1000);
  assert.equal(timed.reason, 'timeout');
  assert.equal(timed.failure, undefined);
  const exited = await runShellCommand(
    execution,
    node(long.replace('setTimeout(() => {}, 20000)', '')),
    10000,
  );
  assert.equal(exited.code, 0);
  assert.equal(exited.reason, undefined);
  assert.equal(exited.failure, undefined);
  const missing = await runShellCommand(
    execution,
    { ...node(''), file: 'mini-harness-no-such-executable' },
    10000,
  );
  assert.ok(missing.failure);
  assert.equal(missing.reason, undefined);
});

test('shell independently decodes UTF-8 and legacy streams, spilling complete characters', async (t) => {
  const execution = await processExecution(t);
  const code =
    'const bytes = Buffer.from("a中😀日本語"); process.stdout.write(bytes.subarray(0, 2)); ' +
    'const legacy = Buffer.from("cfb5cdb3b4edcef3", "hex"); process.stderr.write("error: "); ' +
    'process.stderr.write(legacy.subarray(0, 5)); ' +
    'setTimeout(() => { process.stdout.write(bytes.subarray(2)); process.stderr.write(legacy.subarray(5)); }, 30);';
  const live = { stdout: '', stderr: '' };
  const runShellCommand = createShellRunner(6, 'gbk');
  const result = await runShellCommand(execution, node(code), 10000, undefined, (text, channel) => {
    live[channel] += text;
  });
  assert.equal(result.code, 0);
  assert.equal(result.truncated, true);
  assert.equal(result.stdout, 'a中');
  assert.equal(result.stderr, 'error:');
  assert.ok(result.stdoutOverflow && result.stderrOverflow);
  const directory = dirname(result.stdoutOverflow);
  t.after(() => rm(directory, { recursive: true, force: true }));
  assert.equal(await readFile(result.stdoutOverflow, 'utf8'), '😀日本語');
  assert.equal(await readFile(result.stderrOverflow, 'utf8'), ' 系统错误');
  assert.deepEqual(live, { stdout: 'a中😀日本語', stderr: 'error: 系统错误' });
  const small = await createShellRunner(64, 'gbk')(execution, node(code), 10000);
  assert.equal(small.stdout, 'a中😀日本語');
  assert.equal(small.stderr, 'error: 系统错误');
  assert.equal(small.truncated, false);
  assert.equal(small.stdoutOverflow, undefined);
  assert.equal(small.stderrOverflow, undefined);
});

test('encoding selection does not depend on chunk boundaries, including the probe limit', async () => {
  const cases = [
    [Buffer.from('prefix: 中' + '😀'.repeat(64) + '\n中文'), 'prefix: 中' + '😀'.repeat(64) + '\n中文'],
    [Buffer.from('6572726f723a20cfb5cdb3b4edcef30d0a', 'hex'), 'error: 系统错误\r\n'],
    [Buffer.from('d6d0', 'hex'), '中'],
  ] as const;
  for (const [bytes, expected] of cases) {
    for (const chunks of [[bytes], Array.from(bytes, (byte) => Buffer.from([byte]))]) {
      let output = '';
      for await (const text of decodeOutput(Readable.from(chunks), 'gbk')) output += text;
      assert.equal(output, expected);
    }
  }
});

test('danger detection recognizes literal commands and options rather than text', () => {
  const cases: [ShellDialect, string, boolean][] = [
    ['sh', 'echo reboot', false],
    ['sh', 'rg "rm -rf" src', false],
    ['sh', 'git log --grep="shutdown"', false],
    ['sh', 'git clean -nfd', false],
    ['sh', 'git clean --exclude -f', false],
    ['sh', 'git reset --help', false],
    ['sh', 'rm -- -rf', false],
    ['sh', 'echo "hello; rm -rf build"', false],
    ['sh', 'echo ok # rm -rf build', false],
    ['sh', 'cat <<EOF\nrm -rf build\nEOF', false],
    ['sh', 'rm -rf build', true],
    ['sh', 'cd src && git reset --hard', true],
    ['sh', 'git -C repo clean -fd', true],
    ['sh', 'git push --force-with-lease', true],
    ['sh', 'git push --dry-run --force', false],
    ['sh', 'git push origin :refs/heads/old', true],
    ['cmd', 'echo reboot', false],
    ['cmd', 'echo "ok & rd /s build"', false],
    ['cmd', 'echo ok ^& rd /s build', false],
    ['cmd', 'shutdown /a', false],
    ['cmd', 'RMDIR /S /Q build', true],
    ['cmd', 'cd src && git.exe reset --hard', true],
    ['pwsh', "Write-Output 'Remove-Item -Recurse build'", false],
    ['pwsh', 'Get-Location; Remove-Item -Recurse build', true],
    ['cmd', 'powershell -NoProfile -Command "Remove-Item -Recurse build"', true],
  ];
  for (const [dialect, command, risky] of cases)
    assert.equal(Boolean(dangerousCommand(command, dialect)), risky, command);
});

function terminalOutput(limit: number) {
  const replies: string[] = [];
  const output = new TerminalOutput({ cols: 100, rows: 30 }, limit, (data) => replies.push(data));
  return { output, replies };
}

/** Renders one recording and projects the screen it leaves behind. */
async function render(chunks: readonly string[]) {
  const output = new TerminalOutput({ cols: psreadline.cols, rows: psreadline.rows }, 64000, () => {});
  for (const chunk of chunks) await output.append(chunk);
  return output.snapshot().output;
}

test('terminal output renders a recorded PSReadLine repaint as a screen', async () => {
  // The recording types `git status --short` into pwsh 7 while PSReadLine
  // predicts from history in list view, so every keystroke repaints the input
  // line and a candidate list that Enter erases.
  const screen = await render(psreadline.chunks);
  assert.deepEqual(screen.split('\n'), [
    'PS E:\\psrl> git status --short',
    'fatal: not a git repository (or any of the parent directories): .git',
    'PS E:\\psrl> ',
  ]);
  assert.equal(await render([psreadline.chunks.join('')]), screen);
});

test('terminal output applies repaint commands and answers cursor queries from the screen', async () => {
  const { output, replies } = terminalOutput(64000);
  await output.append('PS E:\\work> ');
  await output.append('\x1b[6n');
  await output.append('\r\n');
  await output.append('\x1b[6n');
  assert.deepEqual(replies, ['\x1b[1;13R', '\x1b[2;1R']);
  await output.append('Downloading 10%\rDone\x1b[K\r\nfinished\u00a0\r\n');
  assert.equal(output.snapshot().output, 'PS E:\\work> \nDone\nfinished\u00a0');
});

test('terminal snapshots report the parsing revision and keep characters whole', async () => {
  const { output } = terminalOutput(4);
  await output.append('中文😀');
  assert.equal(output.revision, 1);
  assert.deepEqual(output.snapshot(), { revision: 1, output: '😀', truncated: true });
  await output.append('\x1b[2J\x1b[H');
  assert.deepEqual(output.snapshot(), { revision: 2, output: '', truncated: false });
});
