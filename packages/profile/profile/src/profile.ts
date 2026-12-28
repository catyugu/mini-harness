import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  lstatSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { writeJson, writeAtomic } from '@mini-harness/file-io';
import { containsPath } from '@mini-harness/path-containment';
import { pluginModule } from '@mini-harness/cordis-loader';
import type { ProfileEntry } from '@mini-harness/cordis-include/profile';
import type { Paths } from '@mini-harness/environment';
import {
  loaderEntries,
  profileDirectory,
  resolveProfileModule,
  readProfile,
  readProfileManifest,
  checkProfileBundle,
  normalizeProfileManifest,
  PROFILE_PATCH_FILENAME,
  type ProfileManifest,
} from '@mini-harness/cordis-include';

const runtimeManifest = fileURLToPath(import.meta.resolve('@catyugu/mini-harness/package.json'));
const installation = realpathSync(dirname(runtimeManifest));
const runtimeName: string = JSON.parse(readFileSync(runtimeManifest, 'utf8')).name;
const runtimeDependency = 'file:' + installation.replaceAll('\\', '/');

function linkRuntime(directory: string) {
  const link = join(directory, 'node_modules', runtimeName);
  const stat = lstatSync(link, { throwIfNoEntry: false });
  if (stat) {
    if (existsSync(link) && realpathSync(link) === installation) return;
    if (!stat.isSymbolicLink()) throw new Error('Profile contains another runtime installation: ' + link);
    unlinkSync(link);
  }
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(installation, link, 'junction');
}

function prepareDependencies(directory: string, paths: Paths) {
  const file = join(directory, 'package.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  if (manifest.dependencies?.[runtimeName] !== runtimeDependency) {
    manifest.dependencies = { ...manifest.dependencies, [runtimeName]: runtimeDependency };
    writeJson(file, manifest);
  }
  // Local Home modules and Profile npm dependencies share the native ESM module identity.
  linkRuntime(paths.home);
  linkRuntime(directory);
  return directory;
}

/** Capture package-owned addresses before npm changes the installed manifests. */
export function profileBundleUpdate(directory: string) {
  const file = join(directory, 'package.json');
  const read = () => JSON.parse(readFileSync(file, 'utf8'));
  const installed = (dependencies: object, verify: boolean) => {
    const result = new Map<string, string | undefined>();
    for (const name of Object.keys(dependencies).sort()) {
      if (name === runtimeName) continue;
      const modules = join(directory, 'node_modules'),
        root = join(modules, name);
      const manifest = join(root, 'package.json');
      if (!containsPath(modules, root) || !existsSync(manifest)) continue;
      const pkg = JSON.parse(readFileSync(manifest, 'utf8')),
        bundle = pkg.miniHarness?.bundle;
      const patch = bundle?.patch;
      const address =
        typeof patch === 'string' && /^\.\/.+\.ya?ml$/.test(patch) ? name + patch.slice(1) : undefined;
      if (verify && bundle !== undefined) {
        if (!address || !pkg.exports) throw new Error(name + ': expected a public YAML bundle export');
        const target = realpathSync(fileURLToPath(resolveProfileModule(address, file)));
        if (!containsPath(realpathSync(root), target)) throw new Error('Bundle outside package: ' + address);
        checkProfileBundle(target);
      }
      result.set(name, address);
    }
    return result;
  };
  const before = installed(read().dependencies ?? {}, false);
  return () => {
    const manifest = read(),
      profile = normalizeProfileManifest(manifest.miniHarness.profile, file);
    const after = installed(manifest.dependencies ?? {}, true);
    const replacements = new Map<string, string | undefined>();
    for (const [name, address] of before) if (address) replacements.set(address, after.get(name));
    const bundles = new Set<string>();
    for (const address of profile.bundles) {
      const next = replacements.has(address) ? replacements.get(address) : address;
      if (next) bundles.add(next);
    }
    for (const [name, address] of after) {
      if (address && !before.get(name)) bundles.add(address);
      if (!address && !before.has(name)) console.warn(name + ': installed without a bundle declaration');
    }
    const next = [...bundles];
    if (!isDeepStrictEqual(next, profile.bundles)) {
      manifest.miniHarness.profile.bundles = next;
      writeJson(file, manifest);
    }
  };
}

export function initializeProfile(name: string, paths: Paths, bundles: readonly string[] = []) {
  return createProfile(name, paths, normalizeProfileManifest({ bundles: [...bundles] }, name));
}

function createProfile(name: string, paths: Paths, profile: ProfileManifest) {
  const directory = profileDirectory(name, paths);
  const manifest = join(directory, 'package.json');
  if (existsSync(manifest) || existsSync(join(directory, PROFILE_PATCH_FILENAME)))
    throw new Error('Profile already exists: ' + name);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeJson(manifest, {
    name: 'mini-harness-profile-' + name.toLowerCase(),
    private: true,
    type: 'module',
    dependencies: { [runtimeName]: runtimeDependency },
    miniHarness: { profile },
  });
  writeAtomic(join(directory, PROFILE_PATCH_FILENAME), '[]\n');
  return prepareDependencies(directory, paths);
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
  return virtual
    ? createProfile(name, paths, manifest)
    : prepareDependencies(profileDirectory(name, paths), paths);
}

export function recreateProfile(name: string, template: string, paths: Paths) {
  const manifest = templateManifest(template);
  rmSync(profileDirectory(name, paths), { recursive: true, force: true });
  return createProfile(name, paths, manifest);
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
) {
  const file = profileFile(name, paths);
  const candidate = selectedManifest(name, paths, template);
  const directory = dirname(file);
  if (
    template !== undefined &&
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
  const url = resolveProfileModule(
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
