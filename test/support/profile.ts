import { bootProfile } from '@mini-harness/host/application';
import { initializeProfile, loadProfile } from '@mini-harness/host/profile';
import { writeJson } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import type { ProfileEntry } from '@mini-harness/plugin-api/configuration';
import { Context } from 'mini-harness/cordis';
import { join } from 'node:path';

export async function startTestProfile(paths: Paths, name: string, plugins: readonly ProfileEntry[]) {
  const directory = initializeProfile(name, paths);
  writeJson(join(directory, 'cordis.yml'), { plugins });
  return bootProfile(name, paths, { interactive: false, shutdown() {} });
}

export function storedProfile(paths: Paths, name = 'web') {
  return loadProfile(name, paths, new Context()).profile.settings;
}

export class MiniHarnessRuntime {
  private app?: Awaited<ReturnType<typeof bootProfile>>;
  constructor(readonly paths: Paths) {}
  async start() {
    this.app = await bootProfile('web', this.paths, {
      interactive: false,
      shutdown: () => void this.stop(),
    });
  }
  get ctx() {
    return this.app!.ctx;
  }
  get loader() {
    return this.ctx.harnessLoader;
  }
  get configuration() {
    return this.ctx.harnessProfile;
  }
  get settings() {
    return this.configuration.settings;
  }
  stop() {
    return this.app?.close() ?? Promise.resolve();
  }
}

export async function createMiniHarnessServer(paths: Paths) {
  const runtime = new MiniHarnessRuntime(paths);
  await runtime.start();
  return { ...runtime.ctx.harnessWeb, runtime, close: () => runtime.stop() };
}
