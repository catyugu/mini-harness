import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { constants } from 'node:os';
import { Readable } from 'node:stream';
import type { ProcessExit, RunningTerminal, TerminalCommand } from './api.ts';
import { releaseConpty } from './conpty.ts';
import { cancelWith } from './executor.ts';

const exec = promisify(execFile);
const require = createRequire(import.meta.url);

/**
 * End the jobs a POSIX terminal started before ending its shell.
 *
 * Job control puts every job in its own process group, and the kernel only
 * signals the foreground group when the session leader exits, so a background
 * job outlives its shell. List the descendants first, then signal them from the
 * leaves up. The listing is a snapshot: a job that detaches, is reparented or
 * starts during the sweep survives. Without a process listing, only the shell
 * itself is terminated.
 */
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
  for (const child of tree.slice(1).reverse()) {
    try {
      process.kill(child, 'SIGKILL');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
}

export function startTerminal(command: TerminalCommand, signal: AbortSignal): RunningTerminal {
  signal.throwIfAborted();
  const { spawn }: typeof import('@lydell/node-pty') = require('@lydell/node-pty');
  const { file, args = [], cwd, env = process.env, columns = 100, rows = 30 } = command;
  const windows = process.platform === 'win32';
  const pty = spawn(file, [...args], {
    cwd,
    env,
    cols: columns,
    rows,
    name: 'xterm',
    // The system ConPTY path in node-pty leaves its input handle open on kill.
    useConptyDll: windows,
  });
  const output = new Readable({
    encoding: 'utf8',
    read() {
      pty.resume();
    },
  });
  let state: 'running' | 'terminating' | 'exited' = 'running';
  let termination: Promise<void> | undefined;
  const data = pty.onData((text) => {
    if (!output.push(text, 'utf8') && state === 'running') pty.pause();
  });
  function terminate() {
    if (state !== 'running') return;
    state = 'terminating';
    pty.resume();
    if (windows) {
      // Closing the pseudoconsole ends the jobs attached to it.
      pty.kill();
      return;
    }
    termination = terminateDescendants(pty.pid)
      .catch(() => undefined)
      .finally(() => {
        if (state !== 'exited') pty.kill('SIGKILL');
      });
  }
  function write(input: string) {
    if (state !== 'running') throw new Error('Terminal is no longer running');
    pty.write(input);
  }
  const release = cancelWith(signal, terminate);
  const exited = new Promise<ProcessExit>((resolve) => {
    const exit = pty.onExit(({ exitCode, signal }) => {
      state = 'exited';
      release();
      data.dispose();
      exit.dispose();
      output.push(null);
      const signals = Object.entries(constants.signals) as [NodeJS.Signals, number][];
      const status = signal
        ? { code: null, signal: signals.find(([, number]) => number === signal)?.[0] ?? null }
        : { code: exitCode ?? null, signal: null };
      resolve(status);
    });
  });
  return {
    output,
    finished: exited.then(async (status) => {
      if (windows) await releaseConpty(pty);
      else await termination;
      return status;
    }),
    signal,
    write,
    resize(columns, rows) {
      if (state !== 'running') throw new Error('Terminal is no longer running');
      pty.resize(columns, rows);
    },
    terminate,
  };
}
