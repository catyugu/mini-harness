import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import type { Paths } from './index.ts';
import { relative, isAbsolute, join, resolve, sep } from 'node:path';

export function containsPath(root: string, candidate: string) {
  const name = relative(root, candidate);
  return !isAbsolute(name) && name !== '..' && !name.startsWith('..' + sep);
}

export function getPaths(cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): Paths {
  const project = resolve(cwd);
  const home = resolve(env.MINI_HARNESS_HOME || join(homedir(), '.mini-harness'));
  return { home: existsSync(home) ? realpathSync(home) : home, cwd: project };
}

export function ensurePaths(paths: Paths) {
  mkdirSync(paths.home, { recursive: true, mode: 0o700 });
}

export function profileDirectory(name: string, paths: Paths) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name) || name.toLowerCase() === 'node_modules')
    throw new Error('Invalid Profile name: ' + name);
  return join(paths.home, 'profiles', name);
}
