import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** Runtime paths are data, not a dependency on the filesystem adapter. */
export interface Paths {
  home: string;
  cwd: string;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessState: { paths: Paths };
  }
}

export function getPaths(cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): Paths {
  const project = resolve(cwd);
  const home = resolve(env.MINI_HARNESS_HOME || join(homedir(), '.mini-harness'));
  return { home: existsSync(home) ? realpathSync(home) : home, cwd: project };
}

export function ensurePaths(paths: Paths) {
  mkdirSync(paths.home, { recursive: true, mode: 0o700 });
}
