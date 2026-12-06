/// <reference lib="es2024.promise" />
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { constants } from 'node:os';
import { Readable } from 'node:stream';
import type { ProcessExit, ProcessLaunch, RunningTerminal } from './api.ts';
import { releaseConpty } from './conpty.ts';

const exec = promisify(execFile);
const require = createRequire(import.meta.url);

function kill(pid: number) {
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

// Shell job control puts background jobs in separate groups.
async function terminateDescendants(pid: number) {
  const { stdout } = await exec('ps', ['-ax', '-o', 'pid=', '-o', 'ppid='], { timeout: 2000 });
  const children = new Map<number, number[]>();
  for (const row of stdout.trim().split('\n')) {
    const [child, parent] = row.trim().split(/\s+/).map(Number);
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

export function startTerminal(command: ProcessLaunch, signal: AbortSignal): RunningTerminal {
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
  const { promise: exited, resolve, reject } = Promise.withResolvers<ProcessExit>();
  const data = pty.onData((text) => {
    if (!output.push(text, 'utf8') && state === 'running') pty.pause();
  });
  const exit = pty.onExit(({ exitCode, signal }) => {
    closeOutput();
    const signals = Object.entries(constants.signals) as [NodeJS.Signals, number][];
    resolve({
      code: signal ? null : (exitCode ?? null),
      signal: signals.find(([, number]) => number === signal)?.[0] ?? null,
    });
  });

  function closeOutput() {
    state = 'closed';
    signal.removeEventListener('abort', terminate);
    data.dispose();
    exit.dispose();
    output.push(null);
  }

  async function stop() {
    pty.resume();
    if (windows) {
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
    termination = stop();
    void termination.catch((error) => {
      if (state !== 'closed') closeOutput();
      reject(error);
    });
  }

  signal.addEventListener('abort', terminate, { once: true });
  if (signal.aborted) terminate();
  return {
    size,
    output,
    finished: exited.then(async (status) => {
      await termination;
      if (windows) await releaseConpty(pty);
      return status;
    }),
    signal,
    write(input) {
      if (state !== 'running') return false;
      pty.write(input);
      return true;
    },
    terminate,
  };
}
