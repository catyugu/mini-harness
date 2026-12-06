import { Context, EntryTree, pluginModule } from 'mini-harness/cordis';
import { bindSdk, resolveModule } from '@mini-harness/platform/modules';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import type { LaunchOptions } from '@mini-harness/plugin-api/profile';
import { profileFile } from './profile.ts';

export async function bootProfile(name: string, paths: Paths, launch: LaunchOptions) {
  const ctx = new Context();
  const releaseSdk = bindSdk();
  const loader = new EntryTree(ctx, async ({ module, source }) => {
    const url = resolveModule(module, source);
    const namespace = await import(url);
    return {
      url,
      plugin: pluginModule(namespace),
      metadata: namespace.metadata,
      composeEntries: namespace.composeEntries,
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
        try {
          await loader.close();
          await ctx.fiber.dispose();
        } finally {
          releaseSdk();
        }
      }
    })());
  try {
    ctx.provide('harnessState', { paths });
    ctx.provide('harnessLaunch', launch);
    ctx.provide('harnessLoader', loader);
    const errors = await loader.update([
      {
        id: '@profile',
        module: 'mini-harness/plugins/profile-include',
        config: { file: profileFile(name, paths), patches: launch.patches ?? [] },
      },
    ]);
    if (!loader.get('@profile')?.active)
      throw errors.get('@profile') ?? new Error('Profile Include is inactive');
    await ctx.parallel('harness/ready');
    await ctx.parallel('harness/start');
    await ctx.parallel('harness/open');
  } catch (error) {
    await close();
    if (error instanceof AggregateError)
      throw new Error(error.message + ': ' + error.errors.map(String).join('; '), { cause: error });
    throw error;
  }
  return { ctx, close };
}
