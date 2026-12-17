/// <reference lib="es2024.promise" />
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { constants } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { IPty } from '@lydell/node-pty';
import type { ProcessExit, ProcessLaunch, RunningTerminal } from '@mini-harness/process';
import { releaseConpty } from './conpty.ts';

const exec = promisify(execFile);
const require = createRequire(import.meta.url);

/** A terminated PTY that does not report exit must not hold provider unload open. */
const abandonTimeoutMs = 5000;

function kill(pid: number) {
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

/**
 * A killed shell leaves its jobs holding the pseudoconsole open, so the tree goes first.
 *
 * Resolves the failure when the kill could not run, or nothing when the shell was gone.
 */
async function killTree(pid: number): Promise<Error | undefined> {
  try {
    process.kill(pid, 0);
  } catch (error) {
    // Any other error still means the shell may exist, so the tree kill is attempted.
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return undefined;
  }
  const root = process.env.SystemRoot ?? process.env.windir;
  if (!root) return new Error('Cannot locate taskkill.exe without SystemRoot or windir');
  try {
    const taskkill = join(root, 'System32', 'taskkill.exe');
    await exec(taskkill, ['/pid', String(pid), '/T', '/F'], { timeout: 5000, windowsHide: true });
    return undefined;
  } catch (error) {
    return error as Error;
  }
}

// Shell job control puts background jobs in separate groups.
async function terminateDescendants(pid: number) {
  const { stdout } = await exec('ps', ['-ax', '-o', 'pid=', '-o', 'ppid='], { timeout: 2000 });
  const children = new Map<number, number[]>();
  for (const row of stdout.trim().split('\n')) {
    const [child, parent] = row.trim().split(/\s+/).map(Number);
    if (child === undefined || parent === undefined || !Number.isInteger(child) || !Number.isInteger(parent))
      continue;
    const siblings = children.get(parent) ?? [];
    siblings.push(child);
    children.set(parent, siblings);
  }
  if (!children.get(process.pid)?.includes(pid)) return;
  const tree = [pid];
  for (const parent of tree) {
    const descendants = children.get(parent);
    if (descendants) tree.push(...descendants);
  }
  for (const child of tree.slice(1).reverse()) kill(child);
}

export function startTerminal(command: ProcessLaunch, signal: AbortSignal, warn: (message: string) => void) {
  signal.throwIfAborted();
  const { spawn }: typeof import('@lydell/node-pty') = require('@lydell/node-pty');
  const { file, args = [], cwd, env = process.env } = command;
  const windows = process.platform === 'win32';
  const size = { cols: 100, rows: 30 };
  const pty = spawn(file, [...args], {
    cwd,
    env,
    ...size,
    name: 'xterm',
    // The system ConPTY path in node-pty leaves its input handle open on kill.
    useConptyDll: windows,
  });
  const output = new Readable({
    encoding: 'utf8',
    read() {
      if (state !== 'closed') pty.resume();
    },
  });
  let state: 'running' | 'terminating' | 'closed' = 'running';
  let termination: Promise<void> | undefined;
  let abandonTimer: NodeJS.Timeout | undefined;
  const exited = Promise.withResolvers<ProcessExit>();
  const failed = Promise.withResolvers<never>();
  const abandoned = Promise.withResolvers<boolean>();
  const data = pty.onData((text) => {
    if (!output.push(text, 'utf8') && state === 'running') pty.pause();
  });
  const exit = pty.onExit(({ exitCode, signal }) => {
    if (state !== 'closed') closeOutput();
    exit.dispose();
    const signals = Object.entries(constants.signals) as [NodeJS.Signals, number][];
    exited.resolve({
      code: signal ? null : (exitCode ?? null),
      signal: signals.find(([, number]) => number === signal)?.[0] ?? null,
    });
  });

  function closeOutput() {
    state = 'closed';
    clearTimeout(abandonTimer);
    signal.removeEventListener('abort', terminate);
    data.dispose();
    output.push(null);
  }

  async function stop() {
    pty.resume();
    if (windows) {
      // The shell must not die first: taskkill then finds no tree, and the surviving
      // jobs keep the pseudoconsole open so node-pty never reports exit.
      const failure = await killTree(pty.pid);
      if (failure) warn('Could not kill terminal process tree ' + pty.pid + ': ' + failure.message);
      pty.kill();
    } else {
      await terminateDescendants(pty.pid).catch(() => undefined);
      // node-pty's POSIX kill swallows signal errors.
      if (state !== 'closed') kill(pty.pid);
    }
  }

  function terminate() {
    if (state !== 'running') return;
    state = 'terminating';
    termination = stop().catch((error) => {
      try {
        if (state !== 'closed') {
          closeOutput();
          // UnixTerminal.destroy closes the master and hangs up the shell.
          // Keep observing a child that ignores the hangup.
          if (!windows) (pty as IPty & { destroy(): void }).destroy();
        }
        failed.reject(error);
        // Exit may never arrive after a failed termination, so the provider stops waiting now.
        abandoned.resolve(true);
      } catch (cleanupError) {
        failed.reject(new AggregateError([error, cleanupError], 'Could not terminate or close the PTY'));
      }
    });
    abandonTimer = setTimeout(() => {
      warn(
        'Terminal process ' + pty.pid + ' did not exit after termination; provider unload stopped waiting',
      );
      abandoned.resolve(true);
    }, abandonTimeoutMs);
  }

  const released = exited.promise.then(async (status) => {
    await termination;
    if (windows) await releaseConpty(pty);
    return status;
  });
  const terminal: RunningTerminal = {
    size,
    output,
    finished: Promise.race([released, failed.promise]),
    signal,
    write(input) {
      if (state !== 'running') return false;
      pty.write(input);
      return true;
    },
    terminate,
  };
  signal.addEventListener('abort', terminate, { once: true });
  if (signal.aborted) terminate();
  return { terminal, abandoned: abandoned.promise };
}
