import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Service } from 'mini-harness/cordis';
import {
  pluginConfiguration,
  pluginEntryFiber,
  type PluginConfiguration,
} from './shared/plugin-configuration.ts';
import { entryAddress } from './entry-address.ts';
import type { ProfileConfigurationStore } from './profile.ts';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import { protectLocal } from '@mini-harness/platform/local-secret';
import { readJson, writeJson } from '@mini-harness/platform/json';
import type { ScopeAddress } from './configuration.ts';
import type { PluginData, PluginSecrets } from './services.ts';
import type { Context } from 'mini-harness/cordis';

function storagePath(service: object, directory: string, name: string, secret = false) {
  const ctx = Service.caller(service);
  const { id, scope } = entryAddress(pluginEntryFiber(ctx));
  ctx.fiber.signal.throwIfAborted();
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error('Invalid private data name');
  const instance = scope ? createHash('sha256').update(scope).digest('hex') : 'application';
  const root = join(directory, encodeURIComponent(id), instance);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = join(root, (secret ? '.' : '') + name + '.json');
  if (secret) {
    if (relative(root, realpathSync(root))) throw new Error('Plugin data directory was redirected');
    const entry = lstatSync(file, { throwIfNoEntry: false });
    if (
      entry &&
      (!entry.isFile() ||
        entry.nlink !== 1 ||
        (process.platform !== 'win32' && (entry.uid !== process.getuid?.() || (entry.mode & 0o077) !== 0)))
    )
      throw new Error('Invalid protected plugin data file');
  }
  return file;
}

function pluginData(directory: string): PluginData {
  return Service.track({
    read(name, fallback) {
      return readJson(storagePath(this, directory, name), fallback);
    },
    write(name, value) {
      writeJson(storagePath(this, directory, name), value);
    },
    remove(name) {
      rmSync(storagePath(this, directory, name), { force: true });
    },
  });
}

function pluginSecrets(directory: string): PluginSecrets {
  const windows = process.platform === 'win32';
  return Service.track({
    read(name) {
      const value = readJson<unknown>(storagePath(this, directory, name, true), undefined);
      if (value === undefined) return;
      if (typeof value !== 'string') throw new Error('Invalid protected plugin data');
      return windows ? protectLocal('Unprotect', Buffer.from(value, 'base64')).toString('utf8') : value;
    },
    write(name, value) {
      if (typeof value !== 'string' || Buffer.byteLength(value) > 16384)
        throw new Error('Invalid protected plugin data');
      writeJson(
        storagePath(this, directory, name, true),
        windows ? protectLocal('Protect', Buffer.from(value)).toString('base64') : value,
      );
    },
    remove(name) {
      rmSync(storagePath(this, directory, name, true), { force: true });
    },
  });
}

export default {
  inject: ['harnessProfile', 'harnessState'],
  provide: ['harnessPluginData', 'harnessPluginSecrets', 'harnessPluginSettings'],
  apply(ctx: Context & { harnessState: { paths: Paths }; harnessProfile: ProfileConfigurationStore }) {
    const directory = join(ctx.harnessState.paths.home, 'plugin-data');
    const profile = ctx.harnessProfile;
    ctx.provide('harnessPluginData', pluginData(directory));
    ctx.provide('harnessPluginSecrets', pluginSecrets(directory));
    ctx.on('profile/scopes-forgotten', (keys) => removeScopeData(directory, keys));
    const handles = new WeakMap<AbortSignal, PluginConfiguration>();
    function configuration(caller: Context) {
      const lifetime = caller.fiber.signal;
      let handle = handles.get(lifetime);
      if (!handle) {
        const { path, scope } = entryAddress(pluginEntryFiber(caller));
        handle = pluginConfiguration(
          caller,
          async (config, signal) => {
            const [id, ...parents] = [...path].reverse();
            type Edit = { id: string; config?: typeof config; entries?: Edit[] };
            let entries: Edit[] = [{ id, config }];
            for (const parent of parents) entries = [{ id: parent, entries }];
            await profile.update(scope ? { scopes: { [scope]: { entries } } } : { plugins: entries }, signal);
          },
          (notify) => profile.subscribe(notify),
        );
        handles.set(lifetime, handle);
      }
      return handle;
    }
    ctx.provide(
      'harnessPluginSettings',
      Service.track<PluginConfiguration>({
        get<T>(key: string) {
          return configuration(Service.caller(this)).get<T>(key);
        },
        patch(values) {
          return configuration(Service.caller(this)).patch(values);
        },
        set(key, value) {
          return configuration(Service.caller(this)).set(key, value);
        },
        subscribe<T>(key: string, listener: (value: T) => void) {
          return configuration(Service.caller(this)).subscribe(key, listener);
        },
      }),
    );
  },
};

function removeScopeData(root: string, keys: readonly ScopeAddress[]) {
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
}
