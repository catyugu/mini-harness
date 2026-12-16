import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Service } from '@mini-harness/cordis';
import { pluginEntryFiber } from '@mini-harness/cordis-loader';
import { entryAddress } from '@mini-harness/scopes';
import type { Paths } from '@mini-harness/platform';
import { CredentialDocument } from './credentials.ts';
import { withLease } from '@mini-harness/platform/lease';
import { readJson, writeJson } from '@mini-harness/platform/json';
import type { ScopeAddress } from '@mini-harness/cordis-include/profile';
import type { CredentialPort, PluginData, PluginSecrets } from './index.ts';
import type { Context } from '@mini-harness/cordis';

function storagePath(service: object, directory: string, name: string) {
  const ctx = Service.caller(service);
  const { id, scope } = entryAddress(pluginEntryFiber(ctx));
  ctx.fiber.signal.throwIfAborted();
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error('Invalid private data name');
  const instance = scope ? createHash('sha256').update(scope).digest('hex') : 'application';
  const root = join(directory, encodeURIComponent(id), instance);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = join(root, name + '.json');
  return file;
}

function pluginData(directory: string): PluginData {
  return Service.track({
    read(name, fallback) {
      return readJson(storagePath(this, directory, name), fallback);
    },
    write(name, value) {
      return withLease(directory + '.lock', () => {
        writeJson(storagePath(this, directory, name), value);
      });
    },
    remove(name) {
      return withLease(directory + '.lock', () => {
        rmSync(storagePath(this, directory, name), { force: true });
      });
    },
  });
}

function credentialScope(scope?: ScopeAddress) {
  return 'plugin-' + (scope ? createHash('sha256').update(scope).digest('hex') : 'application');
}

function secretKey(service: object, name: string) {
  const ctx = Service.caller(service);
  const { id, scope } = entryAddress(pluginEntryFiber(ctx));
  ctx.fiber.signal.throwIfAborted();
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error('Invalid private data name');
  return credentialScope(scope) + '/p' + createHash('sha256').update(id).digest('hex') + '-' + name;
}

function pluginSecrets(credentials: CredentialPort): PluginSecrets {
  return Service.track({
    read(name) {
      const record = credentials.read(secretKey(this, name));
      if (record === undefined) return;
      if (record.kind !== 'grant' || typeof record.payload !== 'string')
        throw new Error('Invalid plugin credential');
      return record.payload;
    },
    async write(name, value) {
      if (typeof value !== 'string' || Buffer.byteLength(value) > 16384)
        throw new Error('Invalid plugin credential');
      await credentials.modify(
        secretKey(this, name),
        () => ({ kind: 'grant', payload: value }),
        Service.caller(this).fiber.signal,
      );
    },
    async remove(name) {
      await credentials.modify(secretKey(this, name), () => undefined, Service.caller(this).fiber.signal);
    },
  });
}

export default {
  inject: ['harnessState'],
  provide: ['harnessPluginData', 'harnessPluginSecrets', 'harnessCredentials'],
  apply(ctx: Context & { harnessState: { paths: Paths } }) {
    const directory = join(ctx.harnessState.paths.home, 'plugin-data');
    const credentials = new CredentialDocument(join(ctx.harnessState.paths.home, '.credentials.yaml'));
    ctx.provide('harnessCredentials', credentials);
    ctx.effect(() => credentials.watch((error) => ctx.logger.error(error)));
    ctx.effect(() => () => credentials.idle());
    ctx.provide('harnessPluginData', pluginData(directory));
    ctx.provide('harnessPluginSecrets', pluginSecrets(credentials));
    ctx.on('profile/scopes-forgotten', async (keys) => {
      removeScopeData(directory, keys);
      for (const key of keys) {
        const scope = credentialScope(key);
        await credentials.idle();
        for (const id of credentials.records(scope).keys())
          await credentials.modify(scope + '/' + id, () => undefined);
      }
    });
  },
};

function removeScopeData(root: string, keys: readonly ScopeAddress[]) {
  return withLease(root + '.lock', () => {
    const info = lstatSync(root, { throwIfNoEntry: false });
    if (!info) return;
    if (!info.isDirectory() || relative(root, realpathSync(root)))
      throw new Error('Plugin data directory has been redirected');
    const instances = [...keys].map((key) => createHash('sha256').update(key).digest('hex'));
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      for (const instance of instances)
        rmSync(join(root, entry.name, instance), { recursive: true, force: true });
    }
  });
}
