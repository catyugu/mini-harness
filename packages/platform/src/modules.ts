import { registerHooks } from 'node:module';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Resolve an ESM specifier in the declaring file's package environment. */
export function resolveModule(name: string, source?: string, fallback?: string): string {
  const specifier = isAbsolute(name) ? pathToFileURL(name).href : name;
  if (!source) return import.meta.resolve(specifier);
  const parentURL = pathToFileURL(source).href;
  const hook = registerHooks({
    resolve(request, context, next) {
      if (request === specifier && context.parentURL === import.meta.url)
        return next(request, { ...context, parentURL });
      return next(request, context);
    },
  });
  try {
    return import.meta.resolve(specifier);
  } catch (error) {
    if (
      !fallback ||
      fallback === source ||
      name.startsWith('.') ||
      isAbsolute(name) ||
      (error as NodeJS.ErrnoException).code !== 'ERR_MODULE_NOT_FOUND'
    )
      throw error;
  } finally {
    hook.deregister();
  }
  return resolveModule(name, fallback);
}
