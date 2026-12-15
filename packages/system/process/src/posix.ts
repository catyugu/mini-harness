/// <reference lib="es2024.promise" />
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { ProcessCommand, ProcessExit } from './index.ts';
import type { NativeProcess } from './executor.ts';

const exec = promisify(execFile);

export function startPosix(
  { file, args = [], cwd, env }: ProcessCommand,
  graceMs: number,
  warn: (message: string) => void,
): NativeProcess {
  const child = spawn(file, args, { cwd, env, stdio: 'pipe', detached: true });
  const direct = Promise.withResolvers<ProcessExit>();
  const empty = Promise.withResolvers<void>();
  const pid = child.pid;
  let exited = false;
  let closed = false;
  let observing = false;
  let polling: NodeJS.Timeout | undefined;
  let escalation: NodeJS.Timeout | undefined;
  let abandonTimer: NodeJS.Timeout | undefined;

  function release() {
    closed = true;
    clearTimeout(polling);
    clearTimeout(escalation);
    clearTimeout(abandonTimer);
  }

  function send(signal: NodeJS.Signals | 0) {
    if (pid === undefined) return false;
    try {
      return process.kill(-pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
      throw error;
    }
  }

  async function observe() {
    if (closed || !exited || observing) return;
    observing = true;
    try {
      let live = send(0);
      if (live) {
        // kill(0) also sees zombies; they no longer execute or own pipes.
        // A process group is not containment: setsid can leave it.
        const { stdout } = await exec('ps', ['-ax', '-o', 'pgid=', '-o', 'stat='], {
          timeout: 1000,
          maxBuffer: 4 * 1024 * 1024,
        });
        live = stdout.split('\n').some((line) => {
          const [group, state] = line.trim().split(/\s+/);
          return Number(group) === pid && state !== undefined && !state.startsWith('Z');
        });
      }
      if (closed) return;
      if (!live) {
        release();
        empty.resolve();
        return;
      }
    } catch (error) {
      empty.reject(error);
      if (!abandonTimer) return;
    } finally {
      observing = false;
    }
    polling = setTimeout(() => void observe(), 100);
    if (abandonTimer) polling.unref();
  }

  child.once('error', (error) => {
    direct.reject(error);
    if (pid === undefined) {
      release();
      empty.resolve();
    } else empty.reject(error);
  });
  child.once('exit', (code, signal) => {
    exited = true;
    direct.resolve({ code, signal });
    void observe();
  });

  return {
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    finished: direct.promise,
    empty: empty.promise,
    terminate() {
      if (closed || escalation) return;
      if (!send('SIGTERM')) return;
      escalation = setTimeout(() => {
        if (closed) return;
        try {
          send('SIGKILL');
        } catch (error) {
          empty.reject(error);
        }
      }, graceMs);
    },
    abandon() {
      if (closed || abandonTimer) return;
      clearTimeout(escalation);
      child.unref();
      // The caller has already received an explicit failure. Keep observing
      // remaining resources for a short, non-blocking best-effort cleanup.
      abandonTimer = setTimeout(() => {
        warn('Could not confirm POSIX process group ' + pid + ' was released');
        release();
      }, graceMs);
      abandonTimer.unref();
      try {
        send('SIGKILL');
      } finally {
        void observe();
      }
    },
  };
}
