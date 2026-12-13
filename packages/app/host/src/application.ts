import { Context } from '@catyugu/mini-harness/cordis';
import { EntryTree, pluginModule } from '@catyugu/mini-harness/cordis-loader';
import { bindSdk, resolveOptionalModule, resolveClientModule } from '@mini-harness/platform/modules';
import type { Paths } from '@mini-harness/platform';
import type { LaunchOptions } from './index.ts';
import { profileFile } from './profile.ts';

export async function bootProfile(name: string, paths: Paths, launch: LaunchOptions) {
  const ctx = new Context();
  const releaseSdk = bindSdk();
  const loader = new EntryTree(ctx, async ({ name, source }) => {
    const url = resolveOptionalModule(name, source);
    if (!url) {
      const client = resolveClientModule(name, source);
      if (!client) throw new Error('No Host or Client export: ' + name);
      const descriptor = resolveOptionalModule(name + '/metadata', source);
      return { url: client, metadata: descriptor ? (await import(descriptor)).metadata : undefined };
    }
    const namespace = await import(url);
    return {
      url,
      plugin: pluginModule(namespace),
      metadata: namespace.metadata,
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
    const { patches = [], ...runtime } = launch;
    const invocation = Object.freeze(
      runtime.interactive
        ? { ...runtime, args: Object.freeze([...runtime.args]), argv: Object.freeze([...runtime.argv]) }
        : runtime,
    );
    ctx.provide('harnessLaunch', invocation);
    ctx.provide('harnessLoader', loader);
    const errors = await loader.update([
      {
        id: '@profile',
        name: '@catyugu/mini-harness/plugins/profile-include',
        config: { file: profileFile(name, paths), patches },
      },
    ]);
    if (errors.has('@profile') || !loader.get('@profile')?.active)
      throw errors.get('@profile') ?? new Error('Profile Include is inactive');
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
