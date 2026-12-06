import { createRequire } from 'node:module';
import { constants } from 'node:os';
import { Readable } from 'node:stream';
import type { ProcessExit, RunningTerminal, TerminalCommand } from './api.ts';
import { cancelWith } from './executor.ts';

const require = createRequire(import.meta.url);

export function loadPty(): typeof import('@lydell/node-pty') {
  try {
    return require('@lydell/node-pty');
  } catch (cause) {
    throw new Error(
      'Native PTY is unavailable. Install mini-harness with optional dependencies on a supported platform.',
      { cause },
    );
  }
}

export function startTerminal(command: TerminalCommand, signal: AbortSignal): RunningTerminal {
  signal.throwIfAborted();
  const { file, args = [], cwd, env = process.env, columns = 100, rows = 30 } = command;
  const pty = loadPty().spawn(file, [...args], {
    cwd,
    env,
    cols: columns,
    rows,
    name: 'xterm',
  });
  const output = new Readable({
    encoding: 'utf8',
    read() {
      pty.resume();
    },
  });
  let state: 'running' | 'terminating' | 'exited' = 'running';
  let force: NodeJS.Timeout | undefined;
  const data = pty.onData((text) => {
    if (!output.push(text, 'utf8') && state === 'running') pty.pause();
  });
  function terminate() {
    if (state !== 'running') return;
    state = 'terminating';
    pty.resume();
    pty.kill();
    // Let an interactive Unix shell hang up its jobs before forcing exit.
    if (process.platform !== 'win32') force = setTimeout(() => pty.kill('SIGKILL'), 500);
  }
  function write(input: string) {
    if (state !== 'running') throw new Error('Terminal is no longer running');
    pty.write(input);
  }
  const release = cancelWith(signal, terminate);
  const finished = new Promise<ProcessExit>((resolve) => {
    const exit = pty.onExit(({ exitCode, signal }) => {
      state = 'exited';
      clearTimeout(force);
      release();
      data.dispose();
      exit.dispose();
      output.push(null);
      const signals = Object.entries(constants.signals) as [NodeJS.Signals, number][];
      resolve(
        signal
          ? { code: null, signal: signals.find(([, number]) => number === signal)?.[0] ?? null }
          : { code: exitCode, signal: null },
      );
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
