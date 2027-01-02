import { existsSync, mkdirSync, readFileSync, rmSync, lstatSync, realpathSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { dirname, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { writeJson, writeAtomic } from '@mini-harness/file-io';
import { containsPath } from '@mini-harness/path-containment';
import { resolveModule } from '@mini-harness/module-resolution';
import { pluginModule } from '@mini-harness/cordis-loader';
import type { ProfileEntry } from '@mini-harness/cordis-include/profile';
import type { Paths } from '@mini-harness/environment';
import {
  loaderEntries,
  profileDirectory,
  readProfile,
  readProfileManifest,
  checkProfileBundle,
  isBundlePackage,
  packageBundlePath,
  normalizeProfileManifest,
  PROFILE_PATCH_FILENAME,
  type ProfileManifest,
} from '@mini-harness/cordis-include';

// Plugins import the active Host's public exports, even from outside the Profile dependency tree.
registerHooks({
  resolve(name, context, next) {
    if (
      context.parentURL === import.meta.url ||
      (name !== '@catyugu/mini-harness' && !name.startsWith('@catyugu/mini-harness/'))
    )
      return next(name, context);
    const conditions = [...context.conditions];
    // Node's CommonJS resolver retains its original parent module, not context.parentURL.
    if (conditions.includes('require'))
      return { url: pathToFileURL(createRequire(import.meta.url).resolve(name)).href, shortCircuit: true };
    // Node caches default ESM resolution by parent/specifier, not by export conditions.
    return next(name, { ...context, parentURL: import.meta.url + '#' + JSON.stringify(conditions) });
  },
});

/** Reconcile the Profile's ordered selection with the persisted dependencies, not its arguments. */
export async function manageProfilePackages(directory: string, run: (directory: string) => Promise<number>) {
  const file = join(directory, 'package.json');
  const read = () => JSON.parse(readFileSync(file, 'utf8'));
  const before = read().dependencies ?? {};
  const status = await run(directory);
  if (status !== 0) return status;
  const manifest = read();
  const profile = normalizeProfileManifest(manifest.miniHarness.profile, file);
  const dependencies = manifest.dependencies ?? {};
  const bundles = new Set(profile.bundles);
  for (const name of bundles)
    if (isBundlePackage(name) && !Object.hasOwn(dependencies, name)) bundles.delete(name);
  for (const name of Object.keys(dependencies)) {
    if (Object.hasOwn(before, name) && !bundles.has(name)) continue;
    if (!existsSync(join(directory, 'node_modules', name, 'package.json'))) continue;
    const patch = packageBundlePath(name, file);
    if (patch) {
      checkProfileBundle(patch);
      bundles.add(name);
    } else {
      console.warn(name + ': installed without a bundle declaration');
      bundles.delete(name);
    }
  }
  const next = [...bundles];
  if (!isDeepStrictEqual(next, profile.bundles)) {
    manifest.miniHarness.profile.bundles = next;
    writeJson(file, manifest);
  }
  return status;
}

export function initializeProfile(name: string, paths: Paths, bundles: readonly string[] = []) {
  return createProfile(name, paths, normalizeProfileManifest({ bundles: [...bundles] }, name));
}

function createProfile(name: string, paths: Paths, profile: ProfileManifest, replace = false) {
  const directory = profileDirectory(name, paths);
  const parent = dirname(directory);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  if (!lstatSync(parent).isDirectory()) throw new Error('Invalid Profile directory: ' + parent);
  const existing = lstatSync(directory, { throwIfNoEntry: false });
  if (existing) {
    if (!replace || !existing.isDirectory()) throw new Error('Profile already exists: ' + name);
    rmSync(directory, { recursive: true });
  }
  mkdirSync(directory, { mode: 0o700 });
  writeJson(join(directory, 'package.json'), {
    name: 'mini-harness-profile-' + name.toLowerCase(),
    private: true,
    type: 'module',
    dependencies: {},
    miniHarness: { profile },
  });
  writeAtomic(join(directory, PROFILE_PATCH_FILENAME), '[]\n');
  writeAtomic(
    join(directory, 'pnpm-workspace.yaml'),
    readFileSync(new URL(import.meta.resolve('@catyugu/mini-harness/profiles/workspace.yaml'))),
  );
  return directory;
}

function templateManifest(name: string) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new Error('Invalid Profile template name: ' + name);
  const file = fileURLToPath(import.meta.resolve('@catyugu/mini-harness/profiles/defaults/' + name + '.yml'));
  if (!existsSync(file)) throw new Error('Unknown Profile: ' + name);
  return normalizeProfileManifest(parse(readFileSync(file, 'utf8')), file);
}

function selectedManifest(name: string, paths: Paths, template?: string) {
  const directory = profileDirectory(name, paths);
  if (template !== undefined) return { manifest: templateManifest(template), virtual: true };
  if (lstatSync(join(directory, 'package.json'), { throwIfNoEntry: false }))
    return { manifest: readProfileManifest(directory), virtual: false };
  if (lstatSync(join(directory, PROFILE_PATCH_FILENAME), { throwIfNoEntry: false }))
    throw new Error('Profile patch exists without a manifest: ' + name);
  return { manifest: templateManifest(name), virtual: true };
}

export function ensureProfile(name: string, paths: Paths) {
  const { manifest, virtual } = selectedManifest(name, paths);
  return virtual ? createProfile(name, paths, manifest) : profileDirectory(name, paths);
}

export function createTemplateProfile(name: string, template: string, paths: Paths, replace = false) {
  return createProfile(name, paths, templateManifest(template), replace);
}

export function profileFile(name: string, paths: Paths) {
  return join(profileDirectory(name, paths), PROFILE_PATCH_FILENAME);
}

export const hostPlacement = { runtime: 'host', defaultRuntime: 'host' };

export function inspectProfile(
  name: string,
  paths: Paths,
  patches: readonly string[],
  defaults = false,
  template?: string,
  replace = false,
) {
  const file = profileFile(name, paths);
  const candidate = selectedManifest(name, paths, template);
  const directory = dirname(file);
  if (
    replace &&
    patches.some(
      (patch) =>
        containsPath(directory, patch) ||
        (existsSync(directory) && containsPath(realpathSync(directory), realpathSync(patch))),
    )
  )
    throw new Error('Patch belongs to the replaced Profile');
  const settings = readProfile(file, patches, defaults, candidate);
  return { ...candidate, settings, file };
}

function pluginUrl({ name, moduleParent: parent }: ProfileEntry, file: string, virtual: boolean) {
  const directory = dirname(file);
  const relative = name.startsWith('./') || name.startsWith('../');
  const target =
    relative || name.startsWith('file:')
      ? fileURLToPath(new URL(name, pathToFileURL(parent)))
      : isAbsolute(name)
        ? name
        : undefined;
  if (
    virtual &&
    ((relative && containsPath(directory, parent)) || (target && containsPath(directory, target)))
  )
    throw new Error('Module belongs to the replaced Profile: ' + name);
  const url = resolveModule(
    name,
    virtual && parent === file ? join(dirname(directory), 'package.json') : parent,
  );
  if (virtual && url.startsWith('file:') && containsPath(directory, fileURLToPath(url)))
    throw new Error('Module belongs to the replaced Profile: ' + name);
  return url;
}

export async function* cliModules(profile: ReturnType<typeof inspectProfile>) {
  const seen = new Set<string>();
  async function* visit(entries: readonly ProfileEntry[]): AsyncGenerator<{ url: string; cli: unknown }> {
    for (const entry of entries) {
      if (entry.disabled === true) continue;
      if (entry.name === 'cordis:group') {
        if (entry.group) yield* visit(entry.config);
        continue;
      }
      const url = pluginUrl(entry, profile.file, profile.virtual);
      if (seen.has(url)) continue;
      seen.add(url);
      const namespace = await import(url).catch((error: unknown) => {
        throw new Error(
          `Cannot import Profile plugin ${url}: ${String(error)}. Prepare its dependencies with the Profile plugin command.`,
          { cause: error },
        );
      });
      pluginModule(namespace);
      if ('cli' in namespace) yield { url, cli: namespace.cli };
    }
  }
  yield* visit(loaderEntries(profile.settings.plugins, hostPlacement));
}
