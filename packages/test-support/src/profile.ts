import type { bootProfile } from '@mini-harness/profile';
import { writeJson } from '@mini-harness/file-io';
import type { Paths } from '@mini-harness/environment';
import type { ProfileEntryInput } from '@mini-harness/cordis-include/profile';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

export async function startTestProfile(paths: Paths, name: string, plugins: readonly ProfileEntryInput[]) {
  const { bootProfile, initializeProfile } = await import('@mini-harness/profile');
  const directory = initializeProfile(name, paths);
  writeJson(join(directory, 'cordis.patch.yml'), [{ insert: plugins }]);
  return bootProfile(name, paths, { interactive: false, shutdown() {} });
}

/** Use a deliberately incomplete custom composition for lifecycle-boundary tests. */
export function setWebRequirements(paths: Paths, services: readonly string[]) {
  const file = join(paths.home, 'profiles', 'web', 'package.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.miniHarness.profile.requires = { services };
  writeJson(file, manifest);
}

type WebServer = MiniHarnessRuntime['ctx']['harnessWeb'] & {
  runtime: MiniHarnessRuntime;
  close(): Promise<void>;
};

export class MiniHarnessRuntime {
  private app?: Awaited<ReturnType<typeof bootProfile>>;
  constructor(readonly paths: Paths) {}
  async start(): Promise<WebServer> {
    const { bootProfile, ensureProfile } = await import('@mini-harness/profile');
    ensureProfile('web', this.paths);
    this.app = await bootProfile('web', this.paths, {
      interactive: false,
      shutdown: () => void this.stop(),
    });
    return { ...this.ctx.harnessWeb, runtime: this, close: () => this.stop() };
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

export function createMiniHarnessServer(paths: Paths) {
  return new MiniHarnessRuntime(paths).start();
}

export function scopeComposition(
  groups: Record<
    string,
    { isolate?: Record<string, true | string>; config?: readonly ProfileEntryInput[] } | null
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
