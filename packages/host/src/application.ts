import { Context, EntryTree, pluginModule } from 'mini-harness/cordis';
import { bindSdk, resolveModule } from '@mini-harness/platform/modules';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import { runProfileLifecycle, type LaunchOptions } from '@mini-harness/plugin-api/profile';
import { checkRequiredEntries, loadProfile } from './profile.ts';

export async function bootProfile(name: string, paths: Paths, launch: LaunchOptions) {
  const ctx = new Context();
  const releaseSdk = bindSdk();
  const loader = new EntryTree(ctx, async ({ module, source }) => {
    const url = resolveModule(module, source);
    const namespace = await import(url);
    return { url, plugin: pluginModule(namespace), metadata: namespace.metadata };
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
    const { profile, entries, drain } = loadProfile(name, paths, ctx, launch.patches);
    ctx.provide('harnessState', { paths });
    ctx.provide('harnessLaunch', launch);
    ctx.provide('harnessLoader', loader);
    ctx.provide('harnessProfile', profile);
    ctx.on('harness/drain', drain);
    await loader.run((composition) =>
      runProfileLifecycle(loader, async () => {
        const errors = await composition.update(entries());
        for (const [id, error] of errors) ctx.logger.error('Plugin %s: %s', id, error);
        await ctx.parallel('profile/configure-scopes', profile.settings.scopes, composition);
      }),
    );
    checkRequiredEntries(ctx, profile.settings);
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
