import { EntryTree, pluginModule, type Context, type EntryOptions } from 'mini-harness/cordis';
import type { BrowserBootstrap, BrowserEntry } from '../shared/bootstrap.ts';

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

function entry({ id, browser, styles = [], config, live }: BrowserEntry): EntryOptions {
  return { id, config, live, module: JSON.stringify([browser, styles]) };
}

export function browserModules(ctx: Context) {
  const entries = new EntryTree(ctx, async ({ module }) => {
    // Stylesheet changes replace the activation even when its canonical ESM URL is unchanged.
    const [browser, styles] = JSON.parse(module) as [string, string[]];
    return {
      plugin: pluginModule(await import(browser)),
      async prepare(context) {
        await Promise.all(styles.map((href) => stylesheet(href, context)));
      },
    };
  });
  let previous = Promise.resolve();
  return (snapshot: BrowserBootstrap) => {
    const update = previous.then(async () => {
      const activationErrors = await entries.update(snapshot.ui.map(entry));
      const failures = new Map<string, unknown>();
      for (const { id } of snapshot.ui) {
        if (activationErrors.has(id)) {
          const error = activationErrors.get(id);
          failures.set(id, new Error('Browser setup failed: ' + String(error), { cause: error }));
        }
      }
      for (const { id } of snapshot.ui) if (entries.get(id)?.active) ctx.emit('browser/configured', id);
      return failures;
    });
    previous = update.then(
      () => {},
      () => {},
    );
    return update;
  };
}
