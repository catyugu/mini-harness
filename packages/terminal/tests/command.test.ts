import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { ProcessCommand } from '@mini-harness/process/api';
import { startTestProfile } from '../../../test/support/profile.ts';
import { createFixturePaths } from '../../../test/support/mock-provider.ts';
import { runShellCommand } from '../src/server/command.ts';
import { dangerousCommand } from '../src/server/risk.ts';
import { TerminalOutput } from '../src/server/terminal-output.ts';
import { readFile, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ShellDialect } from '../src/shared/dialects.ts';

const node = (code: string): ProcessCommand => ({
  file: process.execPath,
  args: ['-e', code],
  cwd: process.cwd(),
});

async function processExecution(t: TestContext) {
  const { root, paths } = createFixturePaths('http://127.0.0.1:1/v1');
  const app = await startTestProfile(paths, 'process', [{ name: '@mini-harness/process' }]);
  t.after(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  return app.ctx.harnessProcess;
}

test('shell reports cancellation and timeouts', { timeout: 15000 }, async (t) => {
  const execution = await processExecution(t);
  const long = 'setTimeout(() => {}, 10000)';
  const controller = new AbortController();
  const cancelled = await runShellCommand(
    execution,
    node('console.log("ready"); ' + long),
    60000,
    64000,
    controller.signal,
    () => controller.abort(),
  );
  assert.equal(cancelled.reason, 'cancelled');
  assert.equal((await runShellCommand(execution, node(long), 100, 64000)).reason, 'timeout');
});

test('each stream preserves Unicode across chunks and spills complete characters independently', async (t) => {
  const execution = await processExecution(t);
  const code =
    'const bytes = Buffer.from("a中😀日本語"); process.stdout.write(bytes.subarray(0, 2)); ' +
    'setTimeout(() => { process.stdout.write(bytes.subarray(2)); process.stderr.write("한글abc"); }, 30);';
  const live = { stdout: '', stderr: '' };
  const result = await runShellCommand(execution, node(code), 10000, 6, undefined, (text, channel) => {
    live[channel] += text;
  });
  assert.equal(result.code, 0);
  assert.equal(result.truncated, true);
  assert.equal(result.stdout, 'a中');
  assert.equal(result.stderr, '한글');
  assert.ok(result.stdoutOverflow && result.stderrOverflow);
  const directory = dirname(result.stdoutOverflow);
  t.after(() => rm(directory, { recursive: true, force: true }));
  assert.equal(await readFile(result.stdoutOverflow, 'utf8'), '😀日本語');
  assert.equal(await readFile(result.stderrOverflow, 'utf8'), 'abc');
  assert.deepEqual(live, { stdout: 'a中😀日本語', stderr: '한글abc' });
  const small = await runShellCommand(execution, node('console.log("中文😀")'), 10000, 64);
  assert.equal(small.stdout, '中文😀\n');
  assert.equal(small.truncated, false);
  assert.equal(small.stdoutOverflow, undefined);
  assert.equal(small.stderrOverflow, undefined);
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

/** The bytes PowerShell's line editor sends while it repaints one input line. */
function redraw(text: string, column: number) {
  const esc = '\x1b';
  return Array.from(
    { length: text.length },
    (_, index) =>
      esc +
      '[?25l' +
      esc +
      '[1;' +
      column +
      'H' +
      esc +
      '[93m' +
      text.slice(0, index + 1) +
      esc +
      '[K' +
      esc +
      '[?25h',
  ).join('');
}

test('terminal output renders in-place redraws instead of appending them', async () => {
  const { output } = terminalOutput(64000);
  const prompt = 'PS E:\\work> ';
  await output.append(prompt);
  await output.append(redraw('git status --short', prompt.length + 1));
  await output.append('\r\n');
  await output.append('on branch main\r\n' + prompt);
  assert.equal(output.read(0).output, 'PS E:\\work> git status --short\non branch main\nPS E:\\work>');
});

test('terminal output applies carriage return and erasure to the current line', async () => {
  const { output } = terminalOutput(64000);
  await output.append('Downloading 10%\rDone\x1b[K\r\nfinished\r\n');
  assert.equal(output.read(0).output, 'Done\nfinished');
});

test('terminal output answers a cursor query with its real position', async () => {
  const { output, replies } = terminalOutput(64000);
  await output.append('PS E:\\work> ');
  await output.append('\x1b[6n');
  assert.match(replies.join(''), /^\x1b\[\d+;\d+R$/);
});

test('terminal reads report the parsing revision and keep complete characters', async () => {
  const { output } = terminalOutput(4);
  await output.append('中文😀');
  assert.equal(output.cursor, 1);
  assert.deepEqual(output.read(0), { revision: 1, output: '😀', truncated: true });
  assert.deepEqual(output.read(1), { revision: 1, output: '😀', truncated: true });
  assert.throws(() => output.read(2), /Invalid terminal revision/);
  await output.append('\x1b[2J\x1b[H');
  assert.deepEqual(output.read(1), { revision: 2, output: '', truncated: false });
});
