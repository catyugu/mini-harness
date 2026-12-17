/// <reference lib="es2024.promise" />
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Readable, Writable } from 'node:stream';
import type { ProcessCommand, ProcessExit } from '@mini-harness/process';
import type { NativeProcess } from './executor.ts';

export function startWindows(
  command: ProcessCommand,
  budgetMs: number,
  graceMs: number,
  warn: (message: string) => void,
): NativeProcess {
  const runner = spawn(process.execPath, [fileURLToPath(new URL('./windows-runner.js', import.meta.url))], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc', 'pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const direct = Promise.withResolvers<ProcessExit>();
  const empty = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  type Phase = 'spawning' | 'starting' | 'running' | 'direct-exited' | 'confirmed' | 'failed' | 'closed';
  let phase: Phase = 'spawning';
  let terminationRequested = false;
  let exited = false;
  let disconnected = false;
  let cleanupTimer: NodeJS.Timeout | undefined;
  const startupTimer = setTimeout(
    () => fail(new Error('Windows process runner startup timed out')),
    budgetMs,
  );

  function release() {
    phase = 'closed';
    clearTimeout(startupTimer);
    clearTimeout(cleanupTimer);
    released.resolve();
  }

  function settle() {
    if (phase === 'closed' || !exited || !disconnected) return;
    if (phase === 'confirmed') {
      empty.resolve();
      release();
    } else if (phase === 'failed') release();
    else fail(new Error('Windows process runner exited without range confirmation'));
  }

  function fail(error: Error) {
    if (phase === 'closed' || phase === 'failed') return;
    phase = 'failed';
    clearTimeout(startupTimer);
    direct.reject(error);
    empty.reject(error);
    // Callers receive the failure now; the provider retains the runner until
    // exit/disconnect or the bounded best-effort cleanup has run.
    clearTimeout(cleanupTimer);
    cleanupTimer = setTimeout(() => {
      warn('Could not confirm Windows process runner was released');
      runner.channel?.unref();
      runner.unref();
      release();
    }, graceMs);
    try {
      if (!exited && runner.pid !== undefined) runner.kill('SIGKILL');
      if (runner.connected) runner.disconnect();
    } catch (error) {
      warn('Windows process runner cleanup failed: ' + String(error));
    }
    if (!runner.channel) disconnected = true;
    settle();
  }

  function send(message: { type: 'start'; command: ProcessCommand } | { type: 'terminate' }) {
    if (!runner.connected) {
      if (message.type === 'start') fail(new Error('Windows process runner IPC is disconnected'));
      return;
    }
    runner.send(message, (error) => {
      // A termination request may race the runner's normal confirmation.
      // Exit/disconnect and the range deadline, not send success, decide the result.
      if (error && message.type === 'start' && phase === 'starting')
        fail(new Error('Windows process runner IPC send failed: ' + error.message));
    });
  }

  runner.once('spawn', () => {
    if (phase !== 'spawning') return;
    phase = 'starting';
    if (terminationRequested) send({ type: 'terminate' });
    else send({ type: 'start', command });
  });
  runner.on('message', (value: unknown) => {
    if (phase === 'closed' || phase === 'failed') return;
    if (typeof value !== 'object' || value === null || !('type' in value))
      return fail(new Error('Invalid Windows process runner message'));
    if (value.type === 'started' && phase === 'starting') {
      phase = 'running';
      clearTimeout(startupTimer);
      return;
    }
    if (
      value.type === 'exit' &&
      phase === 'running' &&
      'code' in value &&
      typeof value.code === 'number' &&
      Number.isInteger(value.code) &&
      value.code >= 0 &&
      value.code <= 0xffffffff
    ) {
      phase = 'direct-exited';
      direct.resolve({ code: value.code, signal: null });
      return;
    }
    if (value.type === 'not-started' && terminationRequested && phase === 'starting') {
      phase = 'direct-exited';
      clearTimeout(startupTimer);
      direct.reject(new DOMException('Process start cancelled', 'AbortError'));
      return;
    }
    if (value.type === 'empty' && phase === 'direct-exited') {
      phase = 'confirmed';
      settle();
      return;
    }
    if (value.type === 'failure' && 'message' in value && typeof value.message === 'string')
      return fail(new Error(value.message));
    fail(new Error('Unexpected Windows process runner message'));
  });
  runner.once('error', (error) => {
    if (runner.pid === undefined) exited = true;
    fail(error);
  });
  runner.once('exit', (code) => {
    exited = true;
    if (code !== 0) fail(new Error('Windows process runner failed (exit ' + code + ')'));
    else if (!disconnected && phase !== 'closed' && phase !== 'failed') {
      // Exit can precede the final IPC message, but a missing disconnect
      // must not leave an already-dead runner holding the invocation open.
      clearTimeout(cleanupTimer);
      cleanupTimer = setTimeout(() => fail(new Error('Windows process runner IPC did not close')), graceMs);
    }
    settle();
  });
  runner.once('disconnect', () => {
    disconnected = true;
    if (phase !== 'confirmed' && phase !== 'failed' && phase !== 'closed')
      fail(new Error('Windows process runner disconnected before range confirmation'));
    settle();
  });

  // Node supports arbitrary stdio descriptors, but its declaration stops at fd 4.
  const pipes: readonly (Readable | Writable | null | undefined)[] = runner.stdio;
  return {
    stdin: pipes[4] as Writable,
    stdout: pipes[5] as Readable,
    stderr: pipes[6] as Readable,
    finished: direct.promise,
    empty: empty.promise,
    released: released.promise,
    terminate() {
      if (terminationRequested || !['spawning', 'starting', 'running'].includes(phase)) return;
      terminationRequested = true;
      if (phase !== 'spawning') send({ type: 'terminate' });
    },
    abandon() {
      fail(new Error('Windows process range could not be confirmed'));
    },
  };
}
