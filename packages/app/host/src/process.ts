import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Paths } from '@mini-harness/environment';
import { createConnection, createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { discover, registerInstance, type Control } from './instances.ts';

interface InstanceStatus {
  id: string;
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
const controlTimeoutMs = 1500;
const host = '127.0.0.1';

function sign(key: string, message: string) {
  return createHmac('sha256', key).update(message).digest('hex');
}

// Do not send the credential to a stale or reused port.
export async function register<T>(
  home: string,
  id: string,
  control: InstanceControl,
  prepare: (requireOffline: () => void) => Promise<T | undefined>,
) {
  return registerInstance(home, id, prepare, async () => {
    const key = randomBytes(32).toString('hex');
    const sockets = new Set<Socket>();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
      socket.on('error', () => socket.destroy());
      socket.setTimeout(controlTimeoutMs, () => socket.destroy());
      let request = '';
      socket.on('data', (chunk: Buffer) => {
        if (request.length + chunk.length > 108) return void socket.destroy();
        request += chunk.toString('ascii');
        if (!request.endsWith('\n')) return;
        socket.removeAllListeners('data');
        const match = /^(status|stop) ([a-f0-9]{32}) ([a-f0-9]{64})\n$/.exec(request);
        if (
          !match ||
          !timingSafeEqual(
            Buffer.from(match[3]!),
            Buffer.from(sign(key, id + ' ' + match[1] + ' ' + match[2])),
          )
        )
          return void socket.destroy();
        const operation = match[1] === 'stop' ? 'stop' : 'status';
        const response = JSON.stringify(control.status(operation));
        socket.end(sign(key, match[2] + response) + ' ' + response, () => {
          if (operation === 'stop') control.shutdown();
        });
      });
    });
    async function close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((done) => server.close(() => done()));
    }
    try {
      server.listen(0, host);
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No local control endpoint');
      return { port: address.port, key, close };
    } catch (error) {
      await close();
      throw error;
    }
  });
}

function readStatus(value: unknown, id: string): InstanceStatus | undefined {
  if (!value || typeof value !== 'object' || !('id' in value) || value.id !== id) return;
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
    return { id, pid, profile, phase, details };
}

async function exchange({ id, key, port }: Control, operation: Operation) {
  const nonce = randomBytes(16).toString('hex');
  const request = operation + ' ' + nonce;
  const socket = createConnection({ host, port });
  const deadline = setTimeout(() => socket.destroy(new Error('Instance timed out: ' + id)), controlTimeoutMs);
  try {
    socket.write(request + ' ' + sign(key, id + ' ' + request) + '\n');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of socket) {
      size += chunk.length;
      if (size > 8192) throw new Error('Invalid instance response');
      chunks.push(chunk);
    }
    const response = Buffer.concat(chunks).toString();
    const body = response.slice(65);
    if (response.slice(0, 65) !== sign(key, nonce + body) + ' ')
      throw new Error('Unauthenticated instance: ' + id);
    const status = readStatus(JSON.parse(body), id);
    if (!status) throw new Error('Invalid instance status: ' + id);
    return status;
  } finally {
    clearTimeout(deadline);
    socket.destroy();
  }
}

export async function detachProfile(argv: readonly string[], paths: Paths) {
  const id = randomUUID();
  const log = join(paths.home, 'server.log');
  const output = openSync(log, 'a', 0o600);
  let child;
  try {
    child = spawn(process.execPath, argv, {
      cwd: paths.cwd,
      env: { ...process.env, MINI_HARNESS_HOME: paths.home, MINI_HARNESS_DETACHED_INSTANCE: id },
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
      const [control] = await discover(paths.home, id);
      const status = control && (await exchange(control, 'status'));
      if (status && status.pid === child.pid && status.phase === 'running') {
        console.log('mini-harness started independently (PID ' + child.pid + '), Instance ' + id);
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

function describe(status: InstanceStatus) {
  return (
    'mini-harness is ' +
    status.phase +
    ' (Profile ' +
    status.profile +
    ', PID ' +
    status.pid +
    '), Instance ' +
    status.id
  );
}

export async function controlInstance(home: string, operation: Operation, id?: string) {
  const controls = await discover(home, id);
  if (!controls.length) {
    console.log(id ? 'Instance ' + id + ' is not running' : 'mini-harness is not running');
    return operation === 'status' ? 1 : 0;
  }
  if (operation === 'status') {
    const statuses = await Promise.all(controls.map((entry) => exchange(entry, 'status')));
    for (const status of statuses) console.log([describe(status), ...status.details].join(' '));
    return 0;
  }
  if (controls.length !== 1)
    throw new Error(
      'Specify an instance ID with mini-harness stop <instance-id>:\n' +
        controls.map(({ id }) => id).join('\n'),
    );
  const target = controls[0]!;
  await exchange(target, 'stop');
  const deadline = Date.now() + 10000;
  do {
    await sleep(75);
    const [current] = await discover(home, target.id);
    if (!current || current.key !== target.key) {
      console.log('mini-harness stopped: ' + target.id);
      return 0;
    }
  } while (Date.now() < deadline);
  throw new Error('Instance is still shutting down: ' + target.id);
}
