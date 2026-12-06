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

export interface TerminalCommand extends ProcessLaunch {
  columns?: number;
  rows?: number;
}

export interface RunningTerminal {
  /** Aborted when the caller or process provider releases this resource. */
  readonly signal: AbortSignal;
  /** A single UTF-8 stream containing both stdout and stderr. */
  readonly output: Readable;
  /** Settles after the terminal exits and its I/O resources are released. */
  readonly finished: Promise<ProcessExit>;
  write(input: string): void;
  interrupt(): void;
  resize(columns: number, rows: number): void;
  terminate(): void;
}

export interface TerminalPort {
  startTerminal(command: TerminalCommand, signal?: AbortSignal): RunningTerminal;
}

export interface ProcessPort {
  start(command: ProcessCommand, signal?: AbortSignal): RunningProcess;
  /** Optional for providers that only support ordinary processes. */
  readonly terminal?: TerminalPort;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessProcess: ProcessPort;
  }
}
