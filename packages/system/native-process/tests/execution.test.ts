/// <reference lib="es2024.promise" />
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ProcessCommand } from '@mini-harness/process';
import { startProcess } from '../src/executor.ts';
import { text } from 'node:stream/consumers';
import type { Readable } from 'node:stream';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { Context } from '@mini-harness/cordis';
import { EntryTree } from '@mini-harness/cordis-loader';
import provider from '../src/index.ts';

const node = (code: string): ProcessCommand => ({
  file: process.execPath,
  args: ['-e', code],
  cwd: process.cwd(),
});

test('a subprocess supports concurrent stdin, stdout and stderr streams', async () => {
  const { child, released } = startProcess(
    node('process.stdin.pipe(process.stdout); process.stderr.write("diagnostic")'),
  );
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
  await released;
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
  void collected.catch(ready.reject);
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
    (exit
      ? 'process.stdin.once("data",()=>process.exit(0));process.stdin.resume()'
      : 'setInterval(()=>{},1000)')
  );
}

test(
  'ordinary process cancellation and direct exit both release the whole managed range',
  { timeout: 45000 },
  async (t) => {
    for (const rootExits of [false, true]) {
      const controller = new AbortController();
      // Windows libuv owns non-detached children of a Node parent separately.
      // A detached child remains in our outer Job but survives the Node root's exit.
      const windows = process.platform === 'win32';
      const { child, released } = startProcess(
        node(parent(parent(blocked, false, windows), rootExits, windows)),
        controller.signal,
      );
      if (!rootExits) child.stdin.end();
      const output = watchPids(child.stdout, 3);
      const stderr = text(child.stderr);
      let verified = false;
      t.after(async () => {
        if (verified) return;
        controller.abort();
        await released;
        for (const pid of output.pids) if (alive(pid)) process.kill(pid, 'SIGKILL');
      });
      await output.ready;
      assert.ok([...output.pids].every(alive), 'All three processes are active before cleanup');
      const observer = new AbortController();
      const waiting = child.waitForExit(observer.signal);
      observer.abort();
      assert.equal(await waiting, false);
      const start = performance.now();
      if (rootExits) child.stdin.end('exit');
      else {
        controller.abort();
        controller.abort();
      }
      const [out, err, status, empty] = await Promise.all([
        output.collected,
        stderr,
        child.finished,
        child.waitForExit(),
      ]);
      assert.equal(empty, true);
      assert.equal(err, '');
      if (rootExits) assert.deepEqual(status, { code: 0, signal: null });
      else assert.notEqual(status.code, 0);
      await released;
      assert.equal(out.match(/pid /g)?.length, 3);
      for (const pid of output.pids) await inactive(pid);
      verified = true;
      console.log(
        'Managed range cleanup (' +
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
    const { child: starting, released: startingReleased } = startProcess(node(blocked), immediate.signal);
    immediate.abort();
    const status = starting.finished.catch((error: unknown) => {
      assert.ok(error instanceof Error && error.name === 'AbortError');
    });
    await Promise.all([status, text(starting.stdout), text(starting.stderr)]);
    assert.equal(await starting.waitForExit(), true);
    await startingReleased;
    assert.throws(() => startProcess(node(blocked), immediate.signal), { name: 'AbortError' });

    // A startup or infrastructure failure is distinct from cancellation.
    const { child: missing, released: missingReleased } = startProcess({
      ...node(''),
      file: 'mini-harness-no-such-executable',
    });
    await Promise.all([
      assert.rejects(missing.finished),
      assert.rejects(missing.waitForExit()),
      missingReleased,
    ]);

    if (process.platform === 'win32') {
      const controller = new AbortController();
      const { child, released } = startProcess(
        node('console.log("pid " + process.ppid); ' + blocked),
        controller.signal,
      );
      child.stdin.end();
      const output = watchPids(child.stdout, 2);
      let verified = false;
      t.after(async () => {
        if (verified) return;
        controller.abort();
        await released;
        for (const pid of output.pids) if (alive(pid)) process.kill(pid, 'SIGKILL');
      });
      await output.ready;
      const [runner, target] = [...output.pids];
      assert.ok(runner && target);
      const start = performance.now();
      process.kill(runner, 'SIGKILL');
      await Promise.all([
        assert.rejects(child.finished),
        assert.rejects(child.waitForExit()),
        output.collected,
        released,
      ]);
      await inactive(target);
      await inactive(runner);
      verified = true;
      assert.ok(performance.now() - start < 10000);
      return;
    }

    for (const operation of ['signal', 'observe'] as const) {
      const controller = new AbortController();
      const { child: held, released: heldReleased } = startProcess(
        node(blocked),
        controller.signal,
        () => {},
      );
      held.stdin.end();
      const output = watchPids(held.stdout, 1);
      const kill = process.kill.bind(process);
      let verified = false;
      t.after(async () => {
        if (verified) return;
        controller.abort();
        for (const pid of output.pids) if (alive(pid)) kill(pid, 'SIGKILL');
        await heldReleased;
      });
      await output.ready;
      const pid = [...output.pids][0]!;
      const denied = Object.assign(new Error('Cannot ' + operation + ' process group'), {
        code: operation === 'signal' ? 'EPERM' : 'EIO',
      });
      const mock = t.mock.method(process, 'kill', (target: number, signal?: NodeJS.Signals | number) => {
        if (
          target === -pid &&
          (operation === 'signal' ? signal === 'SIGTERM' || signal === 'SIGKILL' : signal === 0)
        )
          throw denied;
        return kill(target, signal);
      });
      try {
        const started = performance.now();
        controller.abort();
        await assert.rejects(held.waitForExit(), denied);
        await output.collected;
        if (operation === 'signal') {
          let released = false;
          void heldReleased.then(() => {
            released = true;
          });
          await Promise.resolve();
          assert.equal(released, false, 'Caller failure does not release native ownership');
          assert.equal(alive(pid), true);
        }
        assert.ok(performance.now() - started < 10000);
      } finally {
        mock.mock.restore();
        if (alive(pid)) kill(pid, 'SIGKILL');
      }
      await heldReleased;
      await inactive(pid);
      verified = true;
    }

    // An escaped POSIX session may hold inherited output open. It is deliberately
    // outside the PGID contract; draining must preserve bytes and mark the gap.
    const controller = new AbortController();
    const { child, released } = startProcess(node(parent(blocked, true, true)), controller.signal);
    const output = watchPids(child.stdout, 2);
    t.after(async () => {
      controller.abort();
      for (const pid of output.pids) if (alive(pid)) process.kill(pid, 'SIGKILL');
      await released;
    });
    await output.ready;
    child.stdin.end('exit');
    assert.equal((await child.finished).code, 0);
    assert.equal(await child.waitForExit(), true);
    assert.equal(await child.outputComplete, false);
    assert.equal((await output.collected).match(/pid /g)?.length, 2);
    await released;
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
    const child = processes.start(node(parent(blocked, true, process.platform === 'win32')));
    const output = watchPids(child.stdout, 2);
    const terminal = processes.startTerminal?.(node(code));
    assert.ok(terminal, 'Process provides a native terminal');
    const [, terminalPid] = await Promise.all([output.ready, readyPid(terminal.output, 'tty-ready')]);
    child.stdin.end('exit');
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
