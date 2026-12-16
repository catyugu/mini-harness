import { remoteServices } from '@mini-harness/transport/client';
import { type Context } from '@mini-harness/cordis';
import { EntryTree, pluginModule, sameData, type EntryOptions } from '@mini-harness/cordis-loader';
import type {
  BrowserProfile,
  BrowserEntry,
  PublicPluginConfig,
} from '@mini-harness/transport/client-bootstrap';

function entry({ id, browser, styles, config }: BrowserEntry): EntryOptions {
  return { id, name: browser, resources: styles, config };
}

export function browserModules(ctx: Context) {
  const configurations = new Map<string, PublicPluginConfig>();
  const notifications = new EventTarget();
  ctx.provide('miniConfig', {
    resolve: (id) => ({
      getSnapshot: () => configurations.get(id),
      subscribe(listener) {
        const receive = () => {
          try {
            listener();
          } catch (error) {
            ctx.logger.error(error);
          }
        };
        notifications.addEventListener(id, receive);
        return () => notifications.removeEventListener(id, receive);
      },
    }),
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
  const services = remoteServices(ctx);
  let epoch: string | undefined;
  const entries = new EntryTree(ctx, async ({ name, resources = [] }) => ({
    plugin: pluginModule(await import(name)),
    async prepare(context) {
      await Promise.all(resources.map((href) => stylesheet(href, context)));
    },
  }));
  ctx.effect(() => () => entries.close());
  return {
    disconnect() {
      return entries.run(async () => {
        epoch = undefined;
        await services([]);
      });
    },
    sync(snapshot: BrowserProfile) {
      return entries.run(async (composition) => {
        if (epoch !== snapshot.epoch) {
          await services([]);
          epoch = snapshot.epoch;
        }
        const changed = new Set(configurations.keys());
        for (const [id, value] of Object.entries(snapshot.settings)) {
          const current = configurations.get(id);
          if (current?.version === value.version && sameData(current.config, value.config))
            changed.delete(id);
          else {
            configurations.set(id, value);
            changed.add(id);
          }
        }
        for (const id of changed) if (!Object.hasOwn(snapshot.settings, id)) configurations.delete(id);
        const selected = snapshot.ui.map(entry);
        const stable = changed.size
          ? selected.filter(({ id }) => !changed.has(id) || entries.get(id)?.error === undefined)
          : selected;
        for (const id of changed) notifications.dispatchEvent(new Event(id));
        await services(snapshot.services);
        if (stable.length < selected.length) await composition.update(stable);
        const failures = await composition.update(selected);
        for (const [id, cause] of failures)
          failures.set(id, new Error('Browser setup failed: ' + String(cause), { cause }));
        return failures;
      });
    },
  };
}
