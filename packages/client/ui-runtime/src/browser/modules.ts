import { EntryTree, pluginModule, type Context, type EntryOptions } from '@catyugu/mini-harness/cordis';
import type {
  BrowserBootstrap,
  BrowserEntry,
  PublicPluginConfig,
} from '@mini-harness/transport/client-bootstrap';
import type {} from './config.ts';

function stylesheet(href: string, ctx: Context) {
  const signal = AbortSignal.any([ctx.fiber.signal, AbortSignal.timeout(8000)]);
  return new Promise<void>((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    const abort = () => reject(signal.reason);
    const settle = (error?: Error) => {
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve();
    };
    ctx.effect(() => {
      signal.addEventListener('abort', abort, { once: true });
      link.onload = () => settle();
      link.onerror = () => settle(new Error('Could not load browser stylesheet ' + href));
      document.head.append(link);
      return () => {
        signal.removeEventListener('abort', abort);
        link.remove();
      };
    });
  });
}

function entry({ id, browser, styles }: BrowserEntry): EntryOptions {
  return { id, name: browser, ...(styles === undefined ? {} : { resources: styles }) };
}

export function browserModules(ctx: Context) {
  const configurations = new Map<
    string,
    {
      value: PublicPluginConfig | undefined;
      listeners: Set<() => void>;
    }
  >();
  ctx.provide('miniConfig', {
    resolve(id) {
      let source = configurations.get(id);
      if (!source) {
        source = { value: undefined, listeners: new Set() };
        configurations.set(id, source);
      }
      const observable = source;
      return {
        getSnapshot: () => observable.value,
        subscribe(listener) {
          observable.listeners.add(listener);
          return () => {
            observable.listeners.delete(listener);
            if (!observable.value && !observable.listeners.size) configurations.delete(id);
          };
        },
      };
    },
  });
  let roster = '';
  let failures: ReadonlyMap<string, unknown> = new Map();
  const entries = new EntryTree(ctx, async ({ name, resources = [] }) => ({
    plugin: pluginModule(await import(name)),
    async prepare(context) {
      await Promise.all(resources.map((href) => stylesheet(href, context)));
    },
  }));
  return {
    sync(snapshot: BrowserBootstrap) {
      return entries.run(async (composition) => {
        const retry = new Set<string>();
        for (const id of new Set([...configurations.keys(), ...Object.keys(snapshot.settings)])) {
          let source = configurations.get(id);
          const value = snapshot.settings[id];
          if (!source) {
            if (failures.has(id)) retry.add(id);
            configurations.set(id, { value, listeners: new Set() });
            continue;
          }
          if (
            source.value?.version === value?.version &&
            JSON.stringify(source.value?.config) === JSON.stringify(value?.config)
          )
            continue;
          if (failures.has(id)) retry.add(id);
          source.value = value;
          for (const listener of source.listeners) {
            try {
              listener();
            } catch (error) {
              ctx.logger.error(error);
            }
          }
          if (!value && !source.listeners.size) configurations.delete(id);
        }
        const next = JSON.stringify(snapshot.ui);
        if (roster === next && !retry.size) return failures;
        if (retry.size) await composition.update(snapshot.ui.filter(({ id }) => !retry.has(id)).map(entry));
        const activationErrors = await composition.update(snapshot.ui.map(entry));
        const errors = new Map<string, unknown>();
        for (const { id } of snapshot.ui) {
          if (activationErrors.has(id)) {
            const error = activationErrors.get(id);
            errors.set(id, new Error('Browser setup failed: ' + String(error), { cause: error }));
          }
        }
        failures = errors;
        roster = next;
        return failures;
      });
    },
  };
}
