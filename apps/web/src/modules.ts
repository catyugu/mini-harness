import { type Context } from '@catyugu/mini-harness/cordis';
import { EntryTree, pluginModule, type EntryOptions } from '@catyugu/mini-harness/cordis-loader';
import type {
  BrowserBootstrap,
  BrowserEntry,
  PublicPluginConfig,
} from '@mini-harness/transport/client-bootstrap';

function entry({ id, browser, styles }: BrowserEntry): EntryOptions {
  return { id, name: browser, resources: styles };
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
  const stylesheets = new Map<string, { link: HTMLLinkElement; ready: Promise<void>; owners: number }>();
  function stylesheet(href: string, context: Context) {
    const url = new URL(href, document.baseURI).href;
    if (
      [...document.querySelectorAll<HTMLLinkElement>('head link[data-shell-style]')].some(
        (link) => link.href === url,
      )
    )
      return;
    const signal = AbortSignal.any([context.fiber.signal, AbortSignal.timeout(8000)]);
    signal.throwIfAborted();
    let sheet = stylesheets.get(href);
    if (!sheet) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      const ready = new Promise<void>((resolve, reject) => {
        link.onload = () => resolve();
        link.onerror = () => reject(new Error('Could not load browser stylesheet ' + href));
      });
      document.head.append(link);
      sheet = { link, ready, owners: 0 };
      stylesheets.set(href, sheet);
    }
    const resource = sheet;
    resource.owners++;
    context.effect(() => () => {
      if (--resource.owners === 0) {
        stylesheets.delete(href);
        resource.link.remove();
      }
    });
    return new Promise<void>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      void resource.ready.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  }
  const entries = new EntryTree(ctx, async ({ name, resources = [] }) => ({
    plugin: pluginModule(await import(name)),
    async prepare(context) {
      await Promise.all(resources.map((href) => stylesheet(href, context)));
    },
  }));
  ctx.effect(() => () => entries.close());
  return {
    sync(snapshot: BrowserBootstrap) {
      return entries.run(async (composition) => {
        const retry = new Set<string>();
        for (const id of new Set([...configurations.keys(), ...Object.keys(snapshot.settings)])) {
          let source = configurations.get(id);
          const value = snapshot.settings[id];
          if (!source) {
            if (entries.get(id)?.error !== undefined) retry.add(id);
            configurations.set(id, { value, listeners: new Set() });
            continue;
          }
          if (
            source.value?.version === value?.version &&
            JSON.stringify(source.value?.config) === JSON.stringify(value?.config)
          )
            continue;
          if (entries.get(id)?.error !== undefined) retry.add(id);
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
        if (retry.size) await composition.update(snapshot.ui.filter(({ id }) => !retry.has(id)).map(entry));
        const activationErrors = await composition.update(snapshot.ui.map(entry));
        const errors = new Map<string, unknown>();
        for (const { id } of snapshot.ui) {
          if (activationErrors.has(id)) {
            const error = activationErrors.get(id);
            errors.set(id, new Error('Browser setup failed: ' + String(error), { cause: error }));
          }
        }
        return errors;
      });
    },
  };
}
