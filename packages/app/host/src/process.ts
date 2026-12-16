import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { closeSync, lstatSync, openSync, realpathSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Paths } from '@mini-harness/platform';
import { createConnection, createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { readLocalSecret, writeLocalSecret } from '@mini-harness/platform/local-secret';

export interface InstanceStatus {
  pid: number;
  profile: string;
  phase: 'starting' | 'running' | 'stopping';
  details: string[];
}

interface InstanceControl {
  status(operation: Operation): InstanceStatus;
  shutdown(): void;
}

type Operation = 'status' | 'stop';
type LockAddress = { path: string } | { host: string; port: number };

const controlTimeoutMs = 1500;
const requestLimit = 72;
const responseLimit = 8192;
const controlFile = 'instance-control.json';
const controlFormat = /^(0|1):([a-f0-9]{64})$/;
const unavailable = ['EACCES', 'EPERM', 'EAFNOSUPPORT', 'EPROTONOSUPPORT'];

function lockAddresses(home: string): LockAddress[] {
  const physicalHome = realpathSync(home);
  const hash = createHash('sha256')
    .update(process.platform === 'win32' ? physicalHome.toLowerCase() : physicalHome)
    .digest('hex');
  const name = 'mini-harness-' + hash.slice(0, 32);
  const fallback = { host: '127.0.0.1', port: 49152 + (parseInt(hash.slice(0, 4), 16) % 16384) };
  if (process.platform === 'win32') return [{ path: '\\\\.\\pipe\\' + name }];
  return process.platform === 'linux' ? [{ path: '\0' + name }, fallback] : [fallback];
}

/** Names the instance that holds a home, and the home itself, in a refusal message. */
function instanceHolder(home: string, status: InstanceStatus) {
  const { phase, profile, pid } = status;
  return `mini-harness is already ${phase} (Profile ${profile}, PID ${pid}) for ${home}`;
}

async function busyMessage(home: string) {
  const running = await requestInstance(home, 'status').catch(() => undefined);
  return running ? instanceHolder(home, running) : `mini-harness is already running or starting for ${home}`;
}

export async function lockInstance(home: string, control?: InstanceControl): Promise<() => Promise<void>> {
  const addresses = lockAddresses(home);
  const keyFile = join(home, controlFile);
  const key = control && randomBytes(32).toString('hex');
  const sockets = new Set<Socket>();
  const lock = createServer((socket) => {
    if (!control || !key) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.setTimeout(controlTimeoutMs, () => socket.destroy());
    let request = '';
    socket.on('data', (chunk: Buffer) => {
      if (request.length + chunk.length > requestLimit) {
        socket.destroy();
        return;
      }
      request += chunk.toString('ascii');
      if (!request.endsWith('\n')) return;
      socket.removeAllListeners('data');
      const match = /^(status|stop) ([a-f0-9]{64})\n$/.exec(request);
      if (!match?.[2] || !timingSafeEqual(Buffer.from(match[2]), Buffer.from(key))) {
        socket.destroy();
        return;
      }
      const status = control.status(match[1] === 'stop' ? 'stop' : 'status');
      socket.end(JSON.stringify(status), () => {
        if (match[1] === 'stop') control.shutdown();
      });
    });
  });
  const close = async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((done) => lock.close(() => done()));
  };
  let selected = 0;
  for (const [index, address] of addresses.entries()) {
    try {
      await new Promise<void>((done, reject) => {
        lock.once('error', reject);
        lock.listen(address, () => {
          lock.off('error', reject);
          done();
        });
      });
      selected = index;
      break;
    } catch (error) {
      lock.removeAllListeners('error');
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EADDRINUSE') throw Object.assign(new Error(await busyMessage(home)), { code });
      if (index === addresses.length - 1 || !unavailable.includes(code ?? '')) throw error;
    }
  }
  try {
    if (key) writeLocalSecret(keyFile, `${selected}:${key}`);
  } catch (error) {
    await close();
    throw error;
  }
  return async () => {
    try {
      if (key) rmSync(keyFile, { force: true });
    } finally {
      await close();
    }
  };
}

function readStatus(value: unknown): InstanceStatus | undefined {
  if (!value || typeof value !== 'object') return;
  const { pid, profile, phase, details } = value as Partial<InstanceStatus>;
  if (
    typeof pid === 'number' &&
    Number.isSafeInteger(pid) &&
    pid > 0 &&
    typeof profile === 'string' &&
    (phase === 'starting' || phase === 'running' || phase === 'stopping') &&
    Array.isArray(details) &&
    details.every((detail) => typeof detail === 'string')
  )
    return { pid, profile, phase, details };
}

function exchange(address: LockAddress, request: string): Promise<InstanceStatus | undefined> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(address);
    const timeout = setTimeout(() => socket.destroy(), controlTimeoutMs);
    const chunks: Buffer[] = [];
    let size = 0;
    socket.once('connect', () => socket.write(request));
    socket.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > responseLimit) socket.destroy();
      else chunks.push(chunk);
    });
    socket.once('end', () => {
      if (!size) return;
      try {
        resolve(readStatus(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
      } catch (error) {
        reject(error);
      }
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      if (!['ENOENT', 'ECONNREFUSED', 'ECONNRESET', ...unavailable].includes(error.code ?? '')) reject(error);
    });
    socket.once('close', () => {
      clearTimeout(timeout);
      resolve(undefined);
    });
  });
}

export async function requestInstance(
  home: string,
  operation: Operation,
): Promise<InstanceStatus | undefined> {
  if (!lstatSync(home, { throwIfNoEntry: false })) return;
  const credential = readLocalSecret(join(home, controlFile));
  if (!credential) return;
  const match = controlFormat.exec(credential);
  const address = match && lockAddresses(home)[Number(match[1])];
  if (!match || !address) throw new Error('Invalid instance control key');
  return exchange(address, operation + ' ' + match[2] + '\n');
}

export async function detachProfile(argv: readonly string[], paths: Paths) {
  const log = join(paths.home, 'server.log');
  const output = openSync(log, 'a', 0o600);
  let child;
  try {
    child = spawn(process.execPath, argv, {
      cwd: paths.cwd,
      env: { ...process.env, MINI_HARNESS_HOME: paths.home, MINI_HARNESS_DETACHED_CHILD: '1' },
      detached: true,
      stdio: ['ignore', output, output],
      windowsHide: true,
    });
  } finally {
    closeSync(output);
  }
  try {
    await once(child, 'spawn');
    const deadline = Date.now() + 30000;
    while (child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
      const status = await requestInstance(paths.home, 'status');
      if (status && status.pid === child.pid && status.phase === 'running') {
        console.log('mini-harness started independently (PID ' + child.pid + ')');
        for (const detail of status.details) console.log(detail);
        return;
      }
      await sleep(100);
    }
    const reason = child.exitCode ?? child.signalCode ?? 'startup timed out';
    throw new Error('Detached Profile process did not become ready (' + reason + '). See ' + log);
  } catch (error) {
    child.kill();
    throw error;
  } finally {
    child.unref();
  }
}

export async function controlInstance(home: string, operation: Operation) {
  const status = await requestInstance(home, operation);
  if (!status) {
    console.log('mini-harness is not running');
    return operation === 'status' ? 1 : 0;
  }
  if (operation === 'status') {
    const line = `mini-harness is ${status.phase} (Profile ${status.profile}, PID ${status.pid})`;
    console.log([line, ...status.details].join(' '));
    return 0;
  }
  const deadline = Date.now() + 10000;
  do {
    await sleep(100);
    const current = await requestInstance(home, 'status');
    if (current?.pid === status.pid) continue;
    if (!current) {
      try {
        const unlock = await lockInstance(home);
        await unlock();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') continue;
        throw error;
      }
    }
    console.log('mini-harness stopped');
    return 0;
  } while (Date.now() < deadline);
  throw new Error('mini-harness is still shutting down');
}
