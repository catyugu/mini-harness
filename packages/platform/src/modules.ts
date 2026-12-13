import { registerHooks } from 'node:module';
import { basename, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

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

/** User layers select Profile packages; installed bundles own their own dependencies. */
export function profileModuleParent(
  source: string | undefined,
  profile: string,
  home: string,
  overlays: readonly string[],
) {
  return !source || source === join(home, basename(profile)) || overlays.includes(source) ? profile : source;
}
