import type { Context } from '@mini-harness/cordis';
import { entryFiber, type Entry } from '@mini-harness/cordis-loader';
import { registerHooks } from 'node:module';
import { basename, isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Resolve an ESM specifier from exactly one owning module environment. */
export function resolveModule(name: string, source?: string, conditions?: readonly string[]): string {
  const specifier = isAbsolute(name) ? pathToFileURL(name).href : name;
  if (!source && !conditions) return import.meta.resolve(specifier);
  const parentURL = source ? pathToFileURL(source).href : import.meta.url;
  const hook = registerHooks({
    resolve(request, context, next) {
      if (request === specifier && context.parentURL === import.meta.url)
        return next(request, {
          ...context,
          parentURL,
          conditions: conditions ? [...conditions] : context.conditions,
        });
      return next(request, context);
    },
  });
  try {
    return import.meta.resolve(specifier);
  } finally {
    hook.deregister();
  }
}

/** The Profile runtime link always denotes this installation, including during read-only inspection. */
export function resolveProfileModule(name: string, parent: string) {
  return resolveModule(
    name,
    name === '@catyugu/mini-harness' || name.startsWith('@catyugu/mini-harness/') ? undefined : parent,
  );
}

/** User layers select Profile packages; installed bundles own their own dependencies. */
export function profileModuleParent(
  name: string,
  source: string | undefined,
  profile: string,
  home: string,
  overlays: readonly string[],
) {
  if (source && name.startsWith('.')) return source;
  return !source || source === join(home, basename(profile)) || overlays.includes(source) ? profile : source;
}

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
