import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, isAbsolute, join } from 'node:path';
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

/** Locate a plugin's package boundary and browser resource declarations without importing it. */
export function readPluginPackage(path: string): { root: string; metadata: Record<string, unknown> } {
  const containing = realpathSync(dirname(path));
  for (let root = containing; ; root = dirname(root)) {
    const descriptor = join(root, 'plugin.json');
    const info = lstatSync(descriptor, { throwIfNoEntry: false });
    if (info) {
      if (!info.isFile()) throw new Error('Plugin metadata must be a regular file: ' + descriptor);
      const metadata: unknown = JSON.parse(readFileSync(descriptor, 'utf8'));
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
        throw new Error('Plugin metadata must be an object: ' + descriptor);
      return { root, metadata: metadata as Record<string, unknown> };
    }
    if (lstatSync(join(root, 'package.json'), { throwIfNoEntry: false })) return { root, metadata: {} };
    if (dirname(root) === root) return { root: containing, metadata: {} };
  }
}
