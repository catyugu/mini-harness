import type { Readable, Writable } from 'node:stream';

export interface ProcessLaunch {
  file: string;
  args?: readonly string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
}

export interface ProcessCommand extends ProcessLaunch {
  windowsVerbatimArguments?: boolean;
}

export interface ProcessExit {
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface RunningProcess {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  /** Settles after the child and its stdio close. */
  readonly finished: Promise<ProcessExit>;
}

export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}

export interface RunningTerminal {
  /** The size the PTY was started with. */
  readonly size: TerminalSize;
  /** Aborted when the caller or process provider releases this resource. */
  readonly signal: AbortSignal;
  /** A single UTF-8 stream containing both stdout and stderr. */
  readonly output: Readable;
  /** Settles after the terminal exits and its I/O resources are released. */
  readonly finished: Promise<ProcessExit>;
  /** Returns false once the native terminal stopped accepting input. */
  write(input: string): boolean;
  terminate(): void;
}

export interface ProcessPort {
  start(command: ProcessCommand, signal?: AbortSignal): RunningProcess;
  /** Only providers with native terminal support supply this capability. */
  startTerminal?(command: ProcessLaunch, signal?: AbortSignal): RunningTerminal;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessProcess: ProcessPort;
  }
}
