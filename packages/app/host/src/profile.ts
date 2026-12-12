import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { writeJson, writeAtomic } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import {
  exportProfile,
  readProfile,
  readProfileManifest,
  PROFILE_PATCH_FILENAME,
  type ProfileManifest,
} from '@mini-harness/cordis-include/plugin/profile-include';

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
    miniHarness: { profile },
  });
  writeAtomic(join(directory, PROFILE_PATCH_FILENAME), '[]\n');
  return directory;
}

export function ensureProfile(name: string, paths: Paths) {
  const directory = profileDirectory(name, paths);
  if (existsSync(join(directory, 'package.json'))) {
    readProfileManifest(directory);
    return directory;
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

export function allowsDetachment(name: string, paths: Paths, patches: readonly string[] = []) {
  return readProfile(profileFile(name, paths), patches).detached === true;
}

export function dumpProfile(name: string, paths: Paths, patches: readonly string[], defaults = false) {
  return exportProfile(readProfile(profileFile(name, paths), patches, defaults));
}
