import { registerHooks } from 'node:module';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Use Node's ESM package exports and the declaring file's package environment. */
export function resolveModule(name: string, source?: string) {
  const specifier = isAbsolute(name) ? pathToFileURL(name).href : name;
  if (!source || specifier.startsWith('@catyugu/mini-harness/')) return import.meta.resolve(specifier);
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
  } finally {
    hook.deregister();
  }
}

/** Resolve an optional package face without evaluating its module. */
export function resolveOptionalModule(name: string, source?: string) {
  try {
    return resolveModule(name, source);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED' && code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }
}

export function resolveClientModule(name: string, source?: string) {
  if (name.startsWith('.') || isAbsolute(name) || name.includes(':')) return;
  return resolveOptionalModule(name + '/client', source);
}

/** Plugins resolve the SDK through this installation, even outside its node_modules tree. */
export function bindSdk() {
  const hook = registerHooks({
    resolve(name, context, next) {
      return next(
        name,
        name.startsWith('@catyugu/mini-harness/') ? { ...context, parentURL: import.meta.url } : context,
      );
    },
  });
  return () => hook.deregister();
}
