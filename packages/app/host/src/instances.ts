import { lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readLocalSecret, requirePrivateDirectory, writeLocalSecret } from '@mini-harness/local-secret';
import { acquireLease, tryLease } from '@mini-harness/file-lease';

export type Control = { id: string; port: number; key: string };

const instanceId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function checkId(id: string) {
  if (!instanceId.test(id)) throw new Error('Invalid instance ID');
  return id;
}

// Only admission creates/removes generation records. Offline maintenance keeps this lease until the operation finishes.
async function admission<T>(home: string, action: (directory: string) => T | Promise<T>) {
  requirePrivateDirectory(home);
  using gate = await acquireLease(join(home, '.admission.lock'), 5000);
  if (!gate) throw new Error('Home is busy with startup or offline maintenance');
  const pending = join(home, '.maintenance.pending');
  if (lstatSync(pending, { throwIfNoEntry: false }))
    throw new Error(
      'Interrupted offline maintenance. Verify no writer is running before removing ' + pending,
    );
  const directory = join(home, 'instances');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  requirePrivateDirectory(directory);
  return await action(directory);
}

function owned(directory: string, id: string) {
  const owner = join(directory, id + '.lease');
  const file = join(directory, id + '.json');
  if (!lstatSync(owner, { throwIfNoEntry: false })) {
    if (!lstatSync(file, { throwIfNoEntry: false })) return false;
    throw new Error('Cannot verify instance ' + id + '; missing lease');
  }
  const lease = tryLease(owner);
  if (!lease) return true;
  lease[Symbol.dispose]();
  // Admission prevents an ID being republished during crash cleanup.
  rmSync(file, { force: true });
  rmSync(owner, { force: true });
  return false;
}

function owners(directory: string) {
  const ids = new Set<string>();
  for (const name of readdirSync(directory)) {
    const match = /^(.+)\.(json|lease)$/.exec(name);
    if (match) ids.add(checkId(match[1]!));
  }
  return [...ids].sort().filter((id) => owned(directory, id));
}

function endpoint(directory: string, id: string): Control {
  const secret = readLocalSecret(join(directory, id + '.json'));
  const match = secret && /^(\d{1,5}):([a-f0-9]{64})$/.exec(secret);
  if (!match || !Number(match[1]) || Number(match[1]) > 65535)
    throw new Error('Cannot verify instance ' + id + '; refusing operation');
  return { id, port: Number(match[1]), key: match[2]! };
}

function requireOffline(directory: string) {
  const live = owners(directory);
  if (live.length) throw new Error('Offline maintenance requires stopping all instances: ' + live.join(', '));
}

export function maintain<T>(home: string, action: () => T | Promise<T>) {
  return admission(home, async (directory) => {
    requireOffline(directory);
    // Fail closed if even the independent maintenance owner is terminated during a write.
    const pending = join(home, '.maintenance.pending');
    writeFileSync(pending, String(process.pid), { flag: 'wx', mode: 0o600 });
    try {
      return await action();
    } finally {
      rmSync(pending);
    }
  });
}

export async function discover(home: string, target?: string) {
  if (target !== undefined) checkId(target);
  if (!lstatSync(home, { throwIfNoEntry: false })) return [];
  return admission(home, (directory) => {
    if (target) return owned(directory, target) ? [endpoint(directory, target)] : [];
    return owners(directory).map((id) => endpoint(directory, id));
  });
}

/** Publish the endpoint before reopening admission; closing never waits behind maintenance. */
export function registerInstance<T>(
  home: string,
  id: string,
  prepare: (requireOffline: () => void) => Promise<T | undefined>,
  listen: () => Promise<{ port: number; key: string; close(): Promise<void> }>,
) {
  checkId(id);
  return admission(home, async (directory) => {
    const values = await prepare(() => requireOffline(directory));
    if (!values) return;
    const lease = tryLease(join(directory, id + '.lease'));
    if (!lease) throw new Error('Instance ID is already registered');
    let server: Awaited<ReturnType<typeof listen>> | undefined;
    const close = async () => {
      try {
        await server?.close();
      } finally {
        lease[Symbol.dispose]();
      }
      using gate = tryLease(join(home, '.admission.lock'));
      if (gate) owned(directory, id);
    };
    try {
      server = await listen();
      writeLocalSecret(join(directory, id + '.json'), server.port + ':' + server.key);
      return { values, close };
    } catch (error) {
      await close();
      throw error;
    }
  });
}
