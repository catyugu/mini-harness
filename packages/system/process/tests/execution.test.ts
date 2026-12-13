/// <reference lib="es2024.promise" />
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ProcessCommand } from '../src/index.ts';
import { startProcess } from '../src/executor.ts';
import { text } from 'node:stream/consumers';
import type { Readable } from 'node:stream';
import { once } from 'node:events';
import { setTimeout } from 'node:timers/promises';
import { Context } from '@catyugu/mini-harness/cordis';
import { EntryTree } from '@catyugu/mini-harness/cordis-loader';
import provider from '../src/process.ts';

const node = (code: string): ProcessCommand => ({
  file: process.execPath,
  args: ['-e', code],
  cwd: process.cwd(),
});

test('a subprocess supports concurrent stdin, stdout and stderr streams', async () => {
  const child = startProcess(node('process.stdin.pipe(process.stdout); process.stderr.write("diagnostic")'));
  child.stdin.write('part one');
  child.stdin.end(' and part two');
  const [stdout, stderr, exit] = await Promise.all([text(child.stdout), text(child.stderr), child.finished]);
  assert.equal(stdout, 'part one and part two');
  assert.equal(stderr, 'diagnostic');
  assert.deepEqual(exit, { code: 0, signal: null });
});

test('aborting a subprocess settles after its pipes close', { timeout: 15000 }, async () => {
  const controller = new AbortController();
  const child = startProcess(node('console.log("ready"); setInterval(() => {}, 1000)'), controller.signal);
  const stdout = text(child.stdout);
  const stderr = text(child.stderr);
  await once(child.stdout, 'data');
  controller.abort();
  const [out, err, status] = await Promise.all([stdout, stderr, child.finished]);
  assert.match(out, /ready/);
  assert.equal(err, '');
  assert.notEqual(status.code, 0);
});

async function readyPid(output: Readable, marker: string) {
  let seen = '';
  for await (const chunk of output.iterator({ destroyOnReturn: false })) {
    seen += String(chunk);
    const match = new RegExp(marker + ' (\\d+)[\\r\\n]').exec(seen);
    if (match) return Number(match[1]);
  }
  assert.fail('Process exited before ' + marker);
}

/** A killed child is reaped on a later event-loop turn, so signal 0 answers until then. */
async function waitUntilGone(pid: number) {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      assert.equal((error as NodeJS.ErrnoException).code, 'ESRCH');
      return;
    }
    await setTimeout(10);
  }
  assert.fail('Process ' + pid + ' still answers signal 0 after 200ms');
}

test(
  'a failed PTY signal ends the caller stream and releases provider unload',
  { skip: process.platform === 'win32', timeout: 5000 },
  async (t) => {
    const context = new Context();
    const entries = new EntryTree(context, () => ({ plugin: provider }));
    await entries.update([{ id: 'process', name: 'process' }]);
    const terminal = context.harnessProcess.startTerminal?.(
      node(
        'process.on("SIGHUP", () => {}); console.log("ready " + process.pid); setInterval(() => {}, 1000)',
      ),
    );
    assert.ok(terminal, 'Process provides a native terminal');
    const pid = await readyPid(terminal.output, 'ready');
    const kill = process.kill.bind(process);
    let exited = false;
    t.after(async () => {
      if (!exited) kill(pid, 'SIGKILL');
      await entries.update([]);
    });

    const hungUp = Promise.withResolvers<void>();
    const failure = Object.assign(new Error('Unable to signal PTY process'), { code: 'EPERM' });
    t.mock.method(process, 'kill', (target: number, signal?: NodeJS.Signals | number) => {
      if (target === pid && signal === 'SIGKILL') throw failure;
      if (target === pid && signal === 'SIGHUP') hungUp.resolve();
      return kill(target, signal);
    });

    const failed = assert.rejects(terminal.finished, failure);
    terminal.terminate();
    await Promise.all([failed, text(terminal.output), hungUp.promise]);
    assert.equal(terminal.write('exit\r'), false);

    // The rejection releases unload even though node-pty never reports an exit.
    const aborted = once(terminal.signal, 'abort');
    const unloading = entries.update([]);
    await aborted;
    await unloading;
    assert.equal(kill(pid, 0), true, 'The released child still runs');
    kill(pid, 'SIGKILL');
    // The terminated child answers signal 0 as a zombie until the loop reaps it.
    await waitUntilGone(pid);
    exited = true;
    assert.throws(() => kill(pid, 0), { code: 'ESRCH' });
  },
);

test(
  'unloading Process abandons a terminal that never reports exit',
  { skip: process.platform === 'win32', timeout: 20000 },
  async (t) => {
    const context = new Context();
    const entries = new EntryTree(context, () => ({ plugin: provider }));
    const warnings: string[] = [];
    context.logger.exporter({
      export: (message) => {
        if (message.type === 'warn') warnings.push(String(message.args[1] ?? message.args[0]));
      },
    });
    await entries.update([{ id: 'process', name: 'process' }]);
    const terminal = context.harnessProcess.startTerminal?.(
      node('console.log("ready " + process.pid); setInterval(() => {}, 1000)'),
    );
    assert.ok(terminal, 'Process provides a native terminal');
    const pid = await readyPid(terminal.output, 'ready');
    const kill = process.kill.bind(process);
    t.after(async () => {
      try {
        kill(pid, 'SIGKILL');
      } catch {
        // The child already exited.
      }
    });
    // The shell accepts termination and never performs it, so only the bound settles unload.
    t.mock.method(process, 'kill', (target: number, signal?: NodeJS.Signals | number) => {
      if (target === pid && signal === 'SIGKILL') return true;
      return kill(target, signal);
    });

    const started = Date.now();
    await entries.update([]);
    assert.ok(Date.now() - started >= 4500, 'Provider unload waited for the bound, not forever');
    assert.equal(
      warnings.filter((text) => text.includes('did not exit after termination')).length,
      1,
      'One warning reports the process left behind',
    );
  },
);

test(
  'unloading Process cancels and drains its ordinary and terminal processes',
  { timeout: 15000 },
  async (t) => {
    const context = new Context();
    const entries = new EntryTree(context, () => ({ plugin: provider }));
    t.after(async () => {
      await entries.update([]);
    });
    await entries.update([{ id: 'process', name: 'process' }]);
    const processes = context.harnessProcess;
    const code =
      'console.log((process.stdin.isTTY ? "tty-ready " : "pipe-ready ") + process.pid); setInterval(() => {}, 1000)';
    const child = processes.start(node(code));
    const terminal = processes.startTerminal?.(node(code));
    assert.ok(terminal, 'Process provides a native terminal');
    const pids = await Promise.all([
      readyPid(child.stdout, 'pipe-ready'),
      readyPid(terminal.output, 'tty-ready'),
    ]);
    const starting = processes.start(node(code));
    let startingFinished = false;
    void starting.finished.then(() => {
      startingFinished = true;
    });
    await entries.update([]);
    assert.equal(startingFinished, true);
    assert.equal(terminal.signal.aborted, true);
    await Promise.all([child.finished, terminal.finished]);
    assert.equal(terminal.write('exit\r'), false, 'A released terminal accepts no input');
    for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  },
);
