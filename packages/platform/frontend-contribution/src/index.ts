import type { Context } from '@mini-harness/cordis';
import { entryFiber, type Entry } from '@mini-harness/cordis-loader';
import { fileURLToPath } from 'node:url';

/** Select a companion in another runtime for the lifetime of this activation. */
export function contributeFrontend(ctx: Context, platform: string, module: string) {
  const owner = entryFiber(ctx)?.entry;
  ctx.on('runtime/frontend', (entry, target) => {
    if (entry !== owner || target !== platform) return;
    if (!entry.module?.url) throw new Error('Frontend companion requires a resolved owner module');
    return { module, parent: fileURLToPath(entry.module.url) };
  });
}

declare module '@mini-harness/cordis' {
  interface Events {
    'runtime/frontend'(entry: Entry, platform: string): { module: string; parent?: string } | undefined;
  }
}
