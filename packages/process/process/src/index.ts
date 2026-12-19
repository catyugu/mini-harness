import type { Readable, Writable } from 'node:stream';

/** Resolves true when the work has not settled within the bound. */
export async function timedOut(work: Promise<unknown>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(true), ms);
  });
  try {
    return await Promise.race([work.then(() => false), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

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
  /** The direct process result, independent of descendants and inherited pipes. */
  readonly finished: Promise<ProcessExit>;
  /** True if both output pipes reached EOF without forced drain. */
  readonly outputComplete: Promise<boolean>;
  /** Confirm range exit and local I/O release; false only cancels this observation. */
  waitForExit(signal?: AbortSignal): Promise<boolean>;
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
  /** Resolves after native exit and I/O release. Termination failure ends output and rejects. */
  readonly finished: Promise<ProcessExit>;
  /** Returns false once the native terminal stopped accepting input. */
  write(input: string): boolean;
  /** Requests termination. Native failures are reported through finished. */
  terminate(): void;
}

export interface ProcessPort {
  /** Owns the ordinary process range until cleanup, including descendants after direct exit. */
  start(command: ProcessCommand, signal?: AbortSignal): RunningProcess;
  /** Only providers with native terminal support supply this capability. */
  startTerminal?(command: ProcessLaunch, signal?: AbortSignal): RunningTerminal;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessProcess: ProcessPort;
  }
}
