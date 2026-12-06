import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { constants } from 'node:os';
import { Readable, type Writable } from 'node:stream';
import type { Worker } from 'node:worker_threads';
import type { ProcessExit, RunningTerminal, TerminalCommand } from './api.ts';
import { cancelWith } from './executor.ts';

const require = createRequire(import.meta.url);

const exec = promisify(execFile);
type NativePty = typeof import('@lydell/node-pty');

export function loadPty(): NativePty | undefined {
  try {
    return require('@lydell/node-pty');
  } catch {
    // The distribution is optional and its binary may be missing or unloadable.
    return undefined;
  }
}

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

function releaseConpty(pty: import('@lydell/node-pty').IPty): Promise<number> {
  // In the pinned node-pty build, the Windows exit event is driven by the
  // output socket. It doesn't release the input handle or the outlet worker.
  const { inSocket, _conoutSocketWorker } = (
    pty as unknown as {
      _agent: { inSocket: Writable; _conoutSocketWorker: { _worker: Worker } };
    }
  )._agent;
  inSocket.destroy();
  return _conoutSocketWorker._worker.terminate();
}

export function startTerminal(
  native: NativePty,
  command: TerminalCommand,
  signal: AbortSignal,
): RunningTerminal {
  signal.throwIfAborted();
  const { file, args = [], cwd, env = process.env, columns = 100, rows = 30 } = command;
  const windows = process.platform === 'win32';
  const pty = native.spawn(file, [...args], {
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
      pty.kill();
      return;
    }
    // Interactive shells put jobs in separate process groups.
    termination = terminateDescendants(pty.pid).finally(() => {
      if (state !== 'exited') pty.kill('SIGKILL');
    });
    void termination.catch(() => {});
  }
  function write(input: string) {
    if (state !== 'running') throw new Error('Terminal is no longer running');
    pty.write(input);
  }
  const release = cancelWith(signal, terminate);
  const finished = new Promise<ProcessExit>((resolve, reject) => {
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
      const cleanup = windows ? releaseConpty(pty) : termination;
      if (cleanup) void cleanup.then(() => resolve(status), reject);
      else resolve(status);
    });
  });
  return {
    output,
    finished,
    signal,
    write,
    interrupt: () => write('\x03'),
    resize(columns, rows) {
      if (state !== 'running') throw new Error('Terminal is no longer running');
      pty.resize(columns, rows);
    },
    terminate,
  };
}
