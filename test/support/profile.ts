import { bootProfile, ensureProfile, initializeProfile, profileFile } from '@mini-harness/profile';
import { readProfile } from '@mini-harness/cordis-include';
import { writeJson } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform';
import type { ProfileEntry, ProfileEntryInput } from '@mini-harness/cordis-include/profile';
import { join } from 'node:path';
import { readFileSync, statSync } from 'node:fs';

export async function startTestProfile(paths: Paths, name: string, plugins: readonly ProfileEntryInput[]) {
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

export function storedProfile(paths: Paths, name = 'web') {
  return readProfile(profileFile(name, paths));
}

export class MiniHarnessRuntime {
  private app?: Awaited<ReturnType<typeof bootProfile>>;
  constructor(readonly paths: Paths) {}
  async start() {
    ensureProfile('web', this.paths);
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

export function scopeDeclarations(settings: { plugins: readonly ProfileEntry[] }): ProfileEntry[] {
  return settings.plugins.find(({ id }) => id === 'core:profile-scopes')?.config ?? [];
}

/** Report only the new child output, preserving the launch error even if reading the log fails. */
export async function withStartupDiagnostics<T>(home: string, start: () => Promise<T>): Promise<T> {
  const path = join(home, 'server.log');
  let offset: number | undefined;
  try {
    offset = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
  } catch {
    // Diagnostics are supplementary to the startup result.
  }
  try {
    return await start();
  } catch (error) {
    try {
      if (offset !== undefined) {
        let log = readFileSync(path).subarray(offset).toString('utf8');
        for (const [key, value] of Object.entries(process.env)) {
          if (value && /token|secret|password|credential|api[_-]?key|auth/i.test(key))
            log = log.replaceAll(value, '[redacted]');
        }
        log = log
          .replace(/\b[a-f0-9]{64}\b/gi, '[redacted]')
          .replace(/\bBearer\s+[^\s"'\\]+/gi, 'Bearer [redacted]')
          .replace(
            /((?:token|secret|password|credential|api[_-]?key|authorization)["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi,
            '$1[redacted]',
          )
          .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[redacted]@');
        if (log.trim()) console.error('Detached child startup log:', log);
      }
    } catch {
      // A missing or unreadable log must not replace the original exception.
    }
    throw error;
  }
}
