import { spawn } from 'node:child_process';
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  lstatSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { writeJson, writeAtomic } from '@mini-harness/platform/json';
import { containsPath, profileDirectory } from '@mini-harness/platform/paths';
import { profileModuleParent, resolveProfileModule } from '@mini-harness/platform/modules';
import { pluginModule, type EntryOptions } from '@mini-harness/cordis-loader';
import type { Paths } from '@mini-harness/platform';
import {
  loaderEntries,
  readProfile,
  readProfileManifest,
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

function defaultFile(name: string) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new Error('Invalid Profile template name: ' + name);
  return fileURLToPath(import.meta.resolve('@catyugu/mini-harness/profiles/defaults/' + name + '.yml'));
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
  const file = defaultFile(name);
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
  return { ...candidate, settings };
}

export function pluginUrl(
  { name, source }: Pick<EntryOptions, 'name' | 'source'>,
  file: string,
  paths: Paths,
  patches: readonly string[],
  virtual = false,
) {
  const parent = profileModuleParent(name, source, file, paths.home, patches);
  const directory = dirname(file);
  const relative = name.startsWith('./') || name.startsWith('../');
  const target = isAbsolute(name) ? name : name.startsWith('file:') ? fileURLToPath(name) : undefined;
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

export async function* cliModules(
  profile: ReturnType<typeof inspectProfile>,
  name: string,
  paths: Paths,
  patches: readonly string[],
) {
  const seen = new Set<string>();
  const file = profileFile(name, paths);
  async function* visit(entries: readonly EntryOptions[]): AsyncGenerator<{ url: string; cli: unknown }> {
    for (const entry of entries) {
      if (entry.disabled === true) continue;
      if (entry.name === 'cordis:group') {
        if (entry.group) yield* visit(entry.config);
        continue;
      }
      const url = pluginUrl(entry, file, paths, patches, profile.virtual);
      if (seen.has(url)) continue;
      seen.add(url);
      const namespace = await import(url).catch((error: unknown) => {
        throw new Error(
          'Cannot import Profile plugin ' +
            url +
            ': ' +
            String(error) +
            '. Prepare its dependencies with the Profile plugin command.',
          { cause: error },
        );
      });
      pluginModule(namespace);
      if ('cli' in namespace) yield { url, cli: namespace.cli };
    }
  }
  yield* visit(loaderEntries(profile.settings.plugins, hostPlacement));
}

/** npm comes with regular Node installations; no package manager is shipped with mini-harness. */
function npmCli(env: NodeJS.ProcessEnv = process.env) {
  const cli =
    env.MINI_HARNESS_NPM_CLI ??
    resolve(
      dirname(process.execPath),
      process.platform === 'win32'
        ? 'node_modules/npm/bin/npm-cli.js'
        : '../lib/node_modules/npm/bin/npm-cli.js',
    );
  try {
    accessSync(cli, constants.R_OK);
  } catch {
    throw new Error(
      'npm CLI was not found alongside Node. Install Node with npm or set MINI_HARNESS_NPM_CLI.',
    );
  }
  return cli;
}

/** Use the selected Profile's ordinary npm dependency environment. */
export function runPackageManager(directory: string, args: readonly string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [npmCli(), ...args], {
      cwd: directory,
      env: {
        ...process.env,
        npm_config_install_links: 'false',
        npm_config_ignore_scripts: process.env.npm_config_ignore_scripts ?? 'true',
      },
      stdio: 'inherit',
      windowsHide: true,
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error('npm failed (' + (signal ?? code) + ')'));
    });
  });
}
