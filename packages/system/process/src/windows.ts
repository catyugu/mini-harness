/// <reference lib="es2024.promise" />
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Readable, Writable } from 'node:stream';
import type { ProcessCommand, ProcessExit } from './index.ts';
import type { NativeProcess } from './executor.ts';

export function startWindows(command: ProcessCommand, budgetMs: number): NativeProcess {
  const runner = spawn(process.execPath, [fileURLToPath(new URL('./windows-runner.js', import.meta.url))], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc', 'pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const direct = Promise.withResolvers<ProcessExit>();
  const empty = Promise.withResolvers<void>();
  let spawned = false;
  let cancelled = false;
  let started = false;
  let result = false;
  let confirmed = false;
  let exited = false;
  let disconnected = false;
  let closed = false;
  let finishTimer: NodeJS.Timeout | undefined;
  const startupTimer = setTimeout(
    () => fail(new Error('Windows process runner startup timed out')),
    budgetMs,
  );

  function stopRunner() {
    clearTimeout(startupTimer);
    clearTimeout(finishTimer);
    if (runner.connected) runner.disconnect();
    if (!exited) runner.kill('SIGKILL');
    runner.unref();
  }

  function fail(error: Error) {
    if (closed) return;
    closed = true;
    direct.reject(error);
    empty.reject(error);
    stopRunner();
  }

  function send(message: object) {
    if (closed || confirmed) return;
    if (!runner.connected) return fail(new Error('Windows process runner IPC is disconnected'));
    runner.send(message, (error) => {
      if (error && !confirmed) fail(new Error('Windows process runner IPC send failed: ' + error.message));
    });
  }

  function settle() {
    if (closed || !exited || !disconnected) return;
    if (!confirmed || !result)
      return fail(new Error('Windows process runner exited without range confirmation'));
    closed = true;
    clearTimeout(startupTimer);
    clearTimeout(finishTimer);
    empty.resolve();
  }

  runner.once('spawn', () => {
    spawned = true;
    if (cancelled) send({ type: 'terminate' });
    else send({ type: 'start', command });
  });
  runner.on('message', (value: unknown) => {
    if (closed) return;
    if (typeof value !== 'object' || value === null || !('type' in value))
      return fail(new Error('Invalid Windows process runner message'));
    if (value.type === 'started' && !started && !result) {
      started = true;
      clearTimeout(startupTimer);
      return;
    }
    if (
      value.type === 'exit' &&
      started &&
      !result &&
      'code' in value &&
      typeof value.code === 'number' &&
      Number.isInteger(value.code) &&
      value.code >= 0 &&
      value.code <= 0xffffffff
    ) {
      result = true;
      direct.resolve({ code: value.code, signal: null });
      return;
    }
    if (value.type === 'not-started' && cancelled && !started && !result) {
      result = true;
      clearTimeout(startupTimer);
      direct.reject(new DOMException('Process start cancelled', 'AbortError'));
      return;
    }
    if (value.type === 'empty' && result && !confirmed) {
      confirmed = true;
      finishTimer = setTimeout(() => fail(new Error('Windows process runner did not release IPC')), budgetMs);
      settle();
      return;
    }
    if (value.type === 'failure' && 'message' in value && typeof value.message === 'string')
      return fail(new Error(value.message));
    fail(new Error('Unexpected Windows process runner message'));
  });
  runner.once('error', fail);
  runner.once('exit', (code) => {
    exited = true;
    if (code !== 0) fail(new Error('Windows process runner failed (exit ' + code + ')'));
    else settle();
  });
  runner.once('disconnect', () => {
    disconnected = true;
    if (!confirmed) fail(new Error('Windows process runner disconnected before range confirmation'));
    else settle();
  });

  // Node supports arbitrary stdio descriptors, but its declaration stops at fd 4.
  const pipes: readonly (Readable | Writable | null | undefined)[] = runner.stdio;
  return {
    stdin: pipes[4] as Writable,
    stdout: pipes[5] as Readable,
    stderr: pipes[6] as Readable,
    finished: direct.promise,
    empty: empty.promise,
    terminate() {
      if (cancelled || closed || confirmed) return;
      cancelled = true;
      if (spawned) send({ type: 'terminate' });
    },
    abandon() {
      if (closed) return;
      closed = true;
      stopRunner();
    },
  };
}
