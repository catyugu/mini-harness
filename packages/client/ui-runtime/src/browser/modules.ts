import { EntryTree, pluginModule, type Context, type EntryOptions } from 'mini-harness/cordis';
import type { BrowserBootstrap, BrowserEntry } from '@mini-harness/transport/client-bootstrap';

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

function entry({ id, browser, styles }: BrowserEntry, config: Record<string, unknown>): EntryOptions {
  return { id, config, name: browser, ...(styles === undefined ? {} : { resources: styles }) };
}

export function browserModules(ctx: Context) {
  const entries = new EntryTree(ctx, async ({ name, resources = [] }) => ({
    plugin: pluginModule(await import(name)),
    async prepare(context) {
      await Promise.all(resources.map((href) => stylesheet(href, context)));
    },
  }));
  let settings: BrowserBootstrap['settings'] = {};
  return {
    settings: () => settings,
    sync: (snapshot: BrowserBootstrap) =>
      entries.run(async (composition) => {
        settings = snapshot.settings;
        const activationErrors = await composition.update(
          snapshot.ui.map((item) => entry(item, settings[item.id]?.config ?? {})),
        );
        const failures = new Map<string, unknown>();
        for (const { id } of snapshot.ui) {
          if (activationErrors.has(id)) {
            const error = activationErrors.get(id);
            failures.set(id, new Error('Browser setup failed: ' + String(error), { cause: error }));
          }
        }
        return failures;
      }),
  };
}
