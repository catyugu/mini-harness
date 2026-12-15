/// <reference lib="es2024.promise" />
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ProcessCommand } from '../src/index.ts';
import { startProcess } from '../src/executor.ts';
import { text } from 'node:stream/consumers';
import type { Readable } from 'node:stream';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { Context } from '@mini-harness/cordis';
import { EntryTree } from '@mini-harness/cordis-loader';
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
  const [stdout, stderr, exit, empty, complete] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    child.finished,
    child.waitForExit(),
    child.outputComplete,
  ]);
  assert.equal(empty, true);
  assert.equal(complete, true);
  assert.equal(stdout, 'part one and part two');
  assert.equal(stderr, 'diagnostic');
  assert.deepEqual(exit, { code: 0, signal: null });
});

function alive(pid: number) {
  if (process.platform !== 'win32') {
    const state = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
    if (state.status === 1 && !state.stdout.trim()) return false;
    assert.equal(state.status, 0, state.stderr);
    return !state.stdout.trim().startsWith('Z');
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    assert.equal((error as NodeJS.ErrnoException).code, 'ESRCH');
    return false;
  }
}

async function inactive(pid: number) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (!alive(pid)) return;
    await setTimeout(20);
  }
  assert.fail('Process ' + pid + ' remains active');
}

function watchPids(output: Readable, count: number) {
  const ready = Promise.withResolvers<void>();
  const pids = new Set<number>();
  const collected = (async () => {
    let seen = '';
    for await (const chunk of output) {
      seen += String(chunk);
      for (const match of seen.matchAll(/pid (\d+)\r?\n/g)) pids.add(Number(match[1]));
      if (pids.size === count) ready.resolve();
    }
    if (pids.size !== count) ready.reject(new Error('Process exited before ready: ' + seen));
    return seen;
  })();
  return { pids, collected, ready: ready.promise };
}

const blocked = 'process.on("SIGTERM",()=>{}); console.log("pid " + process.pid); setInterval(()=>{},1000)';
function parent(code: string, exit: boolean, detached = false) {
  return (
    'require("node:child_process").spawn(process.execPath,["-e",' +
    JSON.stringify(code) +
    '],{stdio:"inherit",detached:' +
    detached +
    '}).unref(); console.log("pid " + process.pid); ' +
    (exit ? '' : 'setInterval(()=>{},1000)')
  );
}

test(
  'aborting a subprocess confirms the whole range, including after its direct process exits',
  { timeout: 45000 },
  async (t) => {
    for (const rootExits of [false, true]) {
      const controller = new AbortController();
      const child = startProcess(
        node(parent(parent(blocked, false, process.platform === 'win32'), rootExits)),
        controller.signal,
      );
      child.stdin.end();
      const output = watchPids(child.stdout, 3);
      const stderr = text(child.stderr);
      let verified = false;
      t.after(async () => {
        if (verified) return;
        controller.abort();
        await child.waitForExit().catch(() => {});
        for (const pid of output.pids) if (alive(pid)) process.kill(pid, 'SIGKILL');
      });
      await output.ready;
      if (rootExits) {
        assert.deepEqual(await child.finished, { code: 0, signal: null });
        const observer = new AbortController();
        const waiting = child.waitForExit(observer.signal);
        observer.abort();
        assert.equal(await waiting, false);
        assert.ok([...output.pids].some(alive), 'Descendants still own the range');
      }
      const start = performance.now();
      controller.abort();
      controller.abort();
      const [out, err, status, empty] = await Promise.all([
        output.collected,
        stderr,
        child.finished,
        child.waitForExit(),
      ]);
      assert.equal(empty, true);
      assert.equal(err, '');
      if (!rootExits) assert.notEqual(status.code, 0);
      assert.equal(out.match(/pid /g)?.length, 3);
      for (const pid of output.pids) await inactive(pid);
      verified = true;
      console.log(
        'Managed range cancellation (' +
          process.platform +
          ', direct exited=' +
          rootExits +
          '): ' +
          Math.round(performance.now() - start) +
          'ms; all 3 PIDs inactive',
      );
      assert.ok(performance.now() - start < 10000);
    }

    const immediate = new AbortController();
    const starting = startProcess(node(blocked), immediate.signal);
    immediate.abort();
    const status = starting.finished.catch((error: unknown) => {
      assert.ok(error instanceof Error && error.name === 'AbortError');
    });
    await Promise.all([status, text(starting.stdout), text(starting.stderr)]);
    assert.equal(await starting.waitForExit(), true);
    assert.throws(() => startProcess(node(blocked), immediate.signal), { name: 'AbortError' });

    // A startup or infrastructure failure is distinct from cancellation.
    const missing = startProcess({ ...node(''), file: 'mini-harness-no-such-executable' });
    await Promise.all([assert.rejects(missing.finished), assert.rejects(missing.waitForExit())]);

    if (process.platform === 'win32') {
      const child = startProcess(node('console.log("pid " + process.ppid); ' + blocked));
      child.stdin.end();
      const output = watchPids(child.stdout, 2);
      await output.ready;
      const [runner, target] = [...output.pids];
      assert.ok(runner && target);
      t.after(() => {
        if (alive(runner)) process.kill(runner, 'SIGKILL');
        if (alive(target)) process.kill(target, 'SIGKILL');
      });
      const start = performance.now();
      process.kill(runner, 'SIGKILL');
      await Promise.all([
        assert.rejects(child.finished),
        assert.rejects(child.waitForExit()),
        output.collected,
      ]);
      await inactive(target);
      assert.ok(performance.now() - start < 10000);
      return;
    }

    const failedSignal = new AbortController();
    const held = startProcess(node(blocked), failedSignal.signal, () => {});
    held.stdin.end();
    const heldOutput = watchPids(held.stdout, 1);
    await heldOutput.ready;
    const pid = [...heldOutput.pids][0]!;
    const kill = process.kill.bind(process);
    const denied = Object.assign(new Error('Cannot observe process group'), { code: 'EPERM' });
    const mock = t.mock.method(process, 'kill', (target: number, signal?: NodeJS.Signals | number) => {
      if (target === -pid && signal === 0) throw denied;
      return kill(target, signal);
    });
    try {
      const started = performance.now();
      failedSignal.abort();
      await assert.rejects(held.waitForExit(), denied);
      await heldOutput.collected;
      assert.ok(performance.now() - started < 10000);
    } finally {
      mock.mock.restore();
      if (alive(pid)) kill(pid, 'SIGKILL');
    }
    await inactive(pid);

    // An escaped POSIX session may hold inherited output open. It is deliberately
    // outside the PGID contract; draining must preserve bytes and mark the gap.
    const child = startProcess(node(parent(blocked, true, true)));
    child.stdin.end();
    const output = watchPids(child.stdout, 2);
    t.after(() => {
      for (const pid of output.pids) if (alive(pid)) process.kill(pid, 'SIGKILL');
    });
    await output.ready;
    assert.equal((await child.finished).code, 0);
    assert.equal(await child.waitForExit(), true);
    assert.equal(await child.outputComplete, false);
    assert.equal((await output.collected).match(/pid /g)?.length, 2);
  },
);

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
    const child = processes.start(node(parent(blocked, true)));
    child.stdin.end();
    const output = watchPids(child.stdout, 2);
    const terminal = processes.startTerminal?.(node(code));
    assert.ok(terminal, 'Process provides a native terminal');
    const [, terminalPid] = await Promise.all([output.ready, readyPid(terminal.output, 'tty-ready')]);
    assert.equal((await child.finished).code, 0);
    const pids = [...output.pids, terminalPid];
    const starting = processes.start(node(code));
    let startingFinished = false;
    void starting.finished.then(
      () => {
        startingFinished = true;
      },
      (error: unknown) => {
        assert.ok(error instanceof Error && error.name === 'AbortError');
        startingFinished = true;
      },
    );
    await entries.update([]);
    assert.equal(startingFinished, true);
    assert.equal(terminal.signal.aborted, true);
    await Promise.all([child.finished, child.waitForExit(), starting.waitForExit(), terminal.finished]);
    assert.equal(terminal.write('exit\r'), false, 'A released terminal accepts no input');
    await output.collected;
    for (const pid of pids) await inactive(pid);
  },
);
