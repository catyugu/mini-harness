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
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { writeJson, writeAtomic } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform';
import {
  exportProfile,
  readProfile,
  readProfileManifest,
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

const profileName = /^[a-z0-9][a-z0-9._-]*$/i;

export function profileDirectory(name: string, paths: Paths) {
  if (!profileName.test(name) || name.toLowerCase() === 'node_modules')
    throw new Error('Invalid Profile name: ' + name);
  return join(paths.home, 'profiles', name);
}

function defaultFile(name: string) {
  if (!profileName.test(name)) throw new Error('Invalid Profile template name: ' + name);
  return fileURLToPath(import.meta.resolve('@catyugu/mini-harness/profiles/defaults/' + name + '.yml'));
}

export function initializeProfile(name: string, paths: Paths, bundles: readonly string[] = []) {
  return createProfile(name, paths, { bundles: [...bundles] });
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

export function ensureProfile(name: string, paths: Paths) {
  const directory = profileDirectory(name, paths);
  if (existsSync(join(directory, 'package.json'))) {
    readProfileManifest(directory);
    return prepareDependencies(directory, paths);
  }
  const template = defaultFile(name);
  if (!existsSync(template)) throw new Error('Unknown Profile: ' + name);
  return createProfile(name, paths, parse(readFileSync(template, 'utf8')));
}

export function recreateProfile(name: string, template: string, paths: Paths) {
  const file = defaultFile(template);
  if (!existsSync(file)) throw new Error('Unknown shipped Profile template: ' + template);
  const directory = profileDirectory(name, paths);
  const profile = parse(readFileSync(file, 'utf8'));
  rmSync(directory, { recursive: true, force: true });
  return createProfile(name, paths, profile);
}

export function profileFile(name: string, paths: Paths) {
  return join(ensureProfile(name, paths), PROFILE_PATCH_FILENAME);
}

export function dumpProfile(name: string, paths: Paths, patches: readonly string[], defaults = false) {
  return exportProfile(readProfile(profileFile(name, paths), patches, defaults));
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
