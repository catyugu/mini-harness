import { Context } from '@mini-harness/cordis';
import { EntryTree, pluginModule } from '@mini-harness/cordis-loader';
import { profileModuleParent, resolveModule } from '@mini-harness/platform/modules';
import { resolve } from 'node:path';
import type { Paths } from '@mini-harness/platform';
import type { LaunchOptions } from './index.ts';
import { profileFile } from './profile.ts';

const hostRuntime = 'host';

export async function bootProfile(name: string, paths: Paths, launch: LaunchOptions) {
  const ctx = new Context();
  const file = profileFile(name, paths);
  const { patches: overlays = [], ...runtime } = launch;
  const patches = Object.freeze(overlays.map((path) => resolve(path)));
  const loader = new EntryTree(ctx, async ({ name, source }) => {
    const parent = profileModuleParent(name, source, file, paths.home, patches);
    const url = resolveModule(name, parent);
    const namespace = await import(url);
    return {
      url,
      plugin: pluginModule(namespace),
    };
  });
  let stopping: Promise<void> | undefined;
  const close = () =>
    (stopping ??= (async () => {
      try {
        ctx.emit('harness/seal');
        try {
          await ctx.parallel('harness/quiesce');
        } finally {
          await ctx.parallel('harness/drain');
        }
      } finally {
        await loader.close();
        await ctx.fiber.dispose();
      }
    })());
  try {
    ctx.provide('harnessState', { paths });
    const invocation = Object.freeze(
      runtime.interactive
        ? {
            ...runtime,
            args: Object.freeze([...runtime.args]),
            argv: Object.freeze([...runtime.argv]),
            profile: name,
            patches,
          }
        : { ...runtime, profile: name, patches },
    );
    ctx.provide('harnessLaunch', invocation);
    ctx.provide('harnessLoader', loader);
    const errors = await loader.update([
      {
        id: '@profile',
        name: '@catyugu/mini-harness/cordis-include',
        config: {
          file,
          patches,
          runtime: hostRuntime,
          defaultRuntime: hostRuntime,
        },
      },
    ]);
    if (errors.size)
      throw new Error([...errors].map(([id, error]) => id + ': ' + String(error)).join('; '));
    if (!loader.get('@profile')?.active) throw new Error('Profile Include is inactive');
    for (const event of ['harness/ready', 'harness/start', 'harness/open'] as const) {
      if (invocation.interactive && invocation.signal.aborted) break;
      await ctx.parallel(event);
    }
  } catch (error) {
    await close();
    if (error instanceof AggregateError)
      throw new Error(error.message + ': ' + error.errors.map(String).join('; '), { cause: error });
    throw error;
  }
  return { ctx, close };
}
