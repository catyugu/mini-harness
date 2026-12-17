import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import koffi from 'koffi';
import { DomainError } from '@mini-harness/operation-error';

type Mode = 'exclusive' | 'shared';

function bindLock() {
  const native = koffi.load(null);
  if (process.platform !== 'win32') {
    const flock = native.func('int flock(int, int)');
    return (fd: number, mode: Mode) => {
      if (flock(fd, (mode === 'shared' ? 1 : 2) | 4) === 0) return true; // LOCK_SH/LOCK_EX | LOCK_NB
      const error = koffi.errno();
      if (error === koffi.os.errno.EWOULDBLOCK) return false;
      throw new Error('flock failed (errno ' + error + ')');
    };
  }
  const kernel = koffi.load('kernel32.dll');
  const handle = native.func('uv_get_osfhandle', koffi.pointer('void'), ['int']);
  const lock = kernel.func('__stdcall', 'LockFileEx', 'int', [
    'void *',
    'uint32',
    'uint32',
    'uint32',
    'uint32',
    'void *',
  ]);
  const lastError = kernel.func('__stdcall', 'GetLastError', 'uint32', []);
  return (fd: number, mode: Mode) => {
    // A synchronous byte-range lock, failing immediately on contention.
    if (lock(handle(fd), mode === 'shared' ? 1 : 3, 0, 1, 0, Buffer.alloc(32))) return true;
    const error = lastError();
    if (error === 33) return false; // ERROR_LOCK_VIOLATION
    throw new Error('LockFileEx failed (Win32 ' + error + ')');
  };
}

const lock = bindLock();

/** Lock a stable sidecar, never the data inode replaced by an atomic write. Never unlink a live sidecar. */
export function tryLease(file: string, mode: Mode = 'exclusive'): Disposable | undefined {
  const directory = dirname(file);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory()) throw new Error('Invalid lease directory');
  const fd = openSync(file, constants.O_CREAT | constants.O_RDWR | (constants.O_NOFOLLOW ?? 0), 0o600);
  let acquired = false;
  try {
    if (!lock(fd, mode)) return;
    // The pathname may have been replaced while acquiring the handle.
    const info = fstatSync(fd, { bigint: true });
    const path = lstatSync(file, { bigint: true });
    if (
      !path.isFile() ||
      info.nlink !== 1n ||
      info.ino !== path.ino ||
      info.dev !== path.dev ||
      (process.platform !== 'win32' &&
        (Number(info.uid) !== process.getuid?.() || (info.mode & 0o077n) !== 0n))
    )
      throw new Error('Expected a private, regular lease file');
    acquired = true;
    return { [Symbol.dispose]: () => closeSync(fd) };
  } finally {
    if (!acquired) closeSync(fd);
  }
}

/** Wait without blocking the event loop. Timeout leaves no lease behind. */
export async function acquireLease(file: string, timeoutMs: number, signal?: AbortSignal) {
  const deadline = performance.now() + timeoutMs;
  do {
    signal?.throwIfAborted();
    const lease = tryLease(file);
    if (lease) return lease;
    await sleep(10, undefined, { signal });
  } while (performance.now() < deadline);
}

const delay = new Int32Array(new SharedArrayBuffer(4));

/** Only for short synchronous transactions. Never await, run user code or acquire another waiting lease. */
export function withLease<T>(file: string, change: () => T, mode: Mode = 'exclusive'): T {
  const until = performance.now() + 40;
  do {
    using lease = tryLease(file, mode);
    if (lease) return change();
    Atomics.wait(delay, 0, 0, 2);
  } while (performance.now() < until);
  throw new DomainError('conflict', 'Storage is busy; retry the change');
}
