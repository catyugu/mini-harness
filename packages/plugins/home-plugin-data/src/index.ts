import { sha256 } from '@mini-harness/content-digest';
import { lstatSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Service } from '@mini-harness/cordis';
import { pluginEntryFiber } from '@mini-harness/cordis-loader';
import { entryAddress } from '@mini-harness/scopes';
import type { Paths } from '@mini-harness/environment';
import { CredentialDocument } from './credentials.ts';
import { withLease } from '@mini-harness/file-lease';
import { readJson, writeJson } from '@mini-harness/file-io';
import type { ScopeAddress } from '@mini-harness/cordis-include/profile';
import type { CredentialPort, PluginData, PluginSecrets } from '@mini-harness/plugin-data';
import type { Context } from '@mini-harness/cordis';

function privateOwner(service: object, name: string) {
  const ctx = Service.caller(service);
  const owner = entryAddress(pluginEntryFiber(ctx));
  ctx.fiber.signal.throwIfAborted();
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error('Invalid private data name');
  return owner;
}

function scopeKey(scope?: ScopeAddress) {
  return scope ? sha256(Buffer.from(scope)) : 'application';
}

function storagePath(service: object, directory: string, name: string) {
  const { id, scope } = privateOwner(service, name);
  return join(directory, encodeURIComponent(id), scopeKey(scope), name + '.json');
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

function secretKey(service: object, name: string) {
  const { id, scope } = privateOwner(service, name);
  return 'plugin-' + scopeKey(scope) + '/p' + sha256(Buffer.from(id)) + '-' + name;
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
        const scope = 'plugin-' + scopeKey(key);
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
    const instances = keys.map(scopeKey);
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      for (const instance of instances)
        rmSync(join(root, entry.name, instance), { recursive: true, force: true });
    }
  });
}
