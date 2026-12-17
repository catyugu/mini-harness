/// <reference lib="es2024.promise" />
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { ProcessCommand, ProcessExit } from '@mini-harness/process';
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
  const released = Promise.withResolvers<void>();
  const pid = child.pid;
  let exited = false;
  let phase: 'active' | 'terminating' | 'abandoning' | 'released' = 'active';
  let observing = false;
  let polling: NodeJS.Timeout | undefined;
  let escalation: NodeJS.Timeout | undefined;
  let abandonTimer: NodeJS.Timeout | undefined;

  function release(confirmed: boolean) {
    phase = 'released';
    clearTimeout(polling);
    clearTimeout(escalation);
    clearTimeout(abandonTimer);
    if (confirmed) empty.resolve();
    released.resolve();
  }

  function send(signal: NodeJS.Signals | 0) {
    if (pid === undefined) return false;
    try {
      return process.kill(-pid, signal);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === 'ESRCH') return false;
      // A denied existence probe still needs the process table check below.
      if (process.platform === 'darwin' && signal === 0 && code === 'EPERM') return true;
      throw error;
    }
  }

  const isReleased = () => phase === 'released';

  async function observe() {
    if (isReleased() || !exited || observing) return;
    observing = true;
    try {
      let live = send(0);
      if (live) {
        // kill(0) includes zombies; they no longer execute or own pipes.
        // This scan only runs during the bounded termination/recovery window.
        const { stdout } = await exec('ps', ['-ax', '-o', 'pgid=', '-o', 'stat='], {
          timeout: 1000,
          maxBuffer: 4 * 1024 * 1024,
        });
        live = stdout.split('\n').some((line) => {
          const [group, state] = line.trim().split(/\s+/);
          return Number(group) === pid && state !== undefined && !state.startsWith('Z');
        });
      }
      if (isReleased()) return;
      if (!live) {
        release(true);
        return;
      }
    } catch (error) {
      empty.reject(error);
      if (phase !== 'abandoning') return;
    } finally {
      observing = false;
    }
    if (!isReleased()) polling = setTimeout(() => void observe(), 100);
  }

  child.once('error', (error) => {
    direct.reject(error);
    if (pid === undefined) release(true);
    else empty.reject(error);
  });
  child.once('exit', (code, signal) => {
    exited = true;
    direct.resolve({ code, signal });
    // Check for an empty range before signalling a now-exited root.
    void observe();
  });

  return {
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    finished: direct.promise,
    empty: empty.promise,
    released: released.promise,
    terminate() {
      if (phase !== 'active') return;
      phase = 'terminating';
      if (!send('SIGTERM')) {
        if (exited) release(true);
        return;
      }
      escalation = setTimeout(() => {
        if (phase !== 'terminating') return;
        try {
          if (!send('SIGKILL') && exited) release(true);
        } catch (error) {
          empty.reject(error);
        }
      }, graceMs);
    },
    abandon() {
      if (phase === 'released' || phase === 'abandoning') return;
      phase = 'abandoning';
      clearTimeout(escalation);
      abandonTimer = setTimeout(() => {
        warn('Could not confirm POSIX process group ' + pid + ' was released');
        child.unref();
        release(false);
      }, graceMs);
      try {
        if (!send('SIGKILL') && exited) release(true);
      } finally {
        void observe();
      }
    },
  };
}
