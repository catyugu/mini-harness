import { bootProfile } from '@mini-harness/host/application';
import { initializeProfile, profileFile } from '@mini-harness/host/profile';
import { readProfile } from '@mini-harness/cordis-include/plugin/profile-include';
import { writeJson } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import type { ProfileEntry } from '@mini-harness/plugin-api/configuration';
import { join } from 'node:path';

export async function startTestProfile(paths: Paths, name: string, plugins: readonly ProfileEntry[]) {
  const directory = initializeProfile(name, paths);
  writeJson(join(directory, 'cordis.patch.yml'), [{ insert: plugins }]);
  return bootProfile(name, paths, { interactive: false, shutdown() {} });
}

export function storedProfile(paths: Paths, name = 'web') {
  return readProfile(profileFile(name, paths));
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

export function scopeComposition(
  groups: Record<
    string,
    { isolate?: Record<string, true | string>; config?: readonly ProfileEntry[] } | null
  >,
) {
  return {
    id: 'core:profile-scopes',
    group: true,
    config: Object.entries(groups).flatMap(([id, group]) =>
      group === null ? [] : [{ id, name: 'cordis:group', group: true, config: [], ...group }],
    ),
  };
}

export function scopeDeclarations(settings: { plugins: readonly ProfileEntry[] }): ProfileEntry[] {
  return settings.plugins.find(({ id }) => id === 'core:profile-scopes')?.config ?? [];
}
