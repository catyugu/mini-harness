/// <reference lib="es2024.promise" />
import { PassThrough, type Readable, type Writable } from 'node:stream';
import type { ProcessCommand, ProcessExit, RunningProcess } from './index.ts';
import { startPosix } from './posix.ts';
import { startWindows } from './windows.ts';

const terminationBudgetMs = 10000;
const graceMs = 3000;

export interface NativeProcess {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  finished: Promise<ProcessExit>;
  empty: Promise<void>;
  terminate(): void;
  abandon(): void;
}

export function startProcess(
  command: ProcessCommand,
  signal?: AbortSignal,
  warn: (message: string) => void = (message) => console.warn(message),
): RunningProcess {
  signal?.throwIfAborted();
  const native =
    process.platform === 'win32'
      ? startWindows(command, terminationBudgetMs)
      : startPosix(command, graceMs, warn);
  const direct = Promise.withResolvers<ProcessExit>();
  const drained = Promise.withResolvers<boolean>();
  const settled = Promise.withResolvers<void>();
  // Raw stdio clients need not await every observation to own their resources.
  void direct.promise.catch(() => {});
  void settled.promise.catch(() => {});
  let empty = false;
  let stdinClosed = false;
  let outputClosed = false;
  let complete = true;
  let done = false;
  let deadline: NodeJS.Timeout | undefined;
  let drainTimer: NodeJS.Timeout | undefined;
  let closeTimer: NodeJS.Timeout | undefined;
  let remaining = 2;

  function release() {
    done = true;
    clearTimeout(deadline);
    clearTimeout(drainTimer);
    clearTimeout(closeTimer);
    signal?.removeEventListener('abort', abort);
  }

  function settle() {
    if (!done && empty && outputClosed && stdinClosed) {
      release();
      settled.resolve();
    }
  }

  function closeOutput() {
    for (const { source, stream } of outputs) {
      if (!source.readableEnded) complete = false;
      source.unpipe(stream);
      stream.end();
      source.destroy();
    }
  }

  function fail(error: unknown) {
    if (done) return;
    const failure = error instanceof Error ? error : new Error(String(error));
    release();
    warn('Ordinary process lifecycle failure: ' + failure.message);
    try {
      native.abandon();
    } catch (cleanup) {
      warn('Ordinary process cleanup failed: ' + String(cleanup));
    }
    native.stdin.destroy();
    closeOutput();
    direct.reject(failure);
    drained.resolve(false);
    settled.reject(failure);
  }

  function drain() {
    native.stdin.destroy();
    if (done || (outputClosed && stdinClosed)) return;
    drainTimer = setTimeout(() => {
      closeOutput();
      if (!outputClosed || !stdinClosed)
        closeTimer = setTimeout(() => fail(new Error('Process I/O handles did not close')), 1000);
    }, graceMs);
  }

  function pipe(source: Readable) {
    const stream = new PassThrough();
    source.on('error', fail);
    source.once('close', () => {
      if (!source.readableEnded) complete = false;
      stream.end();
      if (--remaining !== 0) return;
      outputClosed = true;
      drained.resolve(complete);
      settle();
    });
    stream.once('close', () => {
      if (!source.readableEnded) source.destroy();
    });
    source.pipe(stream);
    return { source, stream };
  }

  // Preserve already-buffered output even when a descendant holds a pipe open.
  const outputs = [pipe(native.stdout), pipe(native.stderr)] as const;
  native.stdin.once('close', () => {
    stdinClosed = true;
    settle();
  });
  native.stdin.on('error', (error: NodeJS.ErrnoException) => {
    // A target may exit before consuming all the caller's input.
    if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED') fail(error);
  });
  void native.finished.then(
    (status) => {
      direct.resolve(status);
      drain();
    },
    (error: unknown) => {
      direct.reject(error);
      if (signal?.aborted && error instanceof Error && error.name === 'AbortError') drain();
      else fail(error);
    },
  );
  void native.empty.then(() => {
    empty = true;
    settle();
  }, fail);

  function abort() {
    if (done || deadline) return;
    deadline = setTimeout(
      () => fail(new Error('Process range termination exceeded 10000ms')),
      terminationBudgetMs,
    );
    if (!empty) {
      try {
        native.terminate();
      } catch (error) {
        fail(error);
      }
    }
  }
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();

  return {
    stdin: native.stdin,
    stdout: outputs[0].stream,
    stderr: outputs[1].stream,
    finished: direct.promise,
    outputComplete: drained.promise,
    waitForExit(observer) {
      if (!observer) return settled.promise.then(() => true);
      if (observer.aborted) return Promise.resolve(false);
      return new Promise<boolean>((resolve, reject) => {
        const cancel = () => resolve(false);
        observer.addEventListener('abort', cancel, { once: true });
        void settled.promise.then(
          () => {
            observer.removeEventListener('abort', cancel);
            resolve(true);
          },
          (error: unknown) => {
            observer.removeEventListener('abort', cancel);
            reject(error);
          },
        );
      });
    },
  };
}
