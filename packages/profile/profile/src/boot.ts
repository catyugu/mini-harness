import { randomUUID } from 'node:crypto';
import { Context } from '@mini-harness/cordis';
import { EntryTree, pluginModule } from '@mini-harness/cordis-loader';
import { resolve } from 'node:path';
import type { Paths } from '@mini-harness/environment';
import type { LaunchOptions } from './index.ts';
import { resolveProfileModule } from '@mini-harness/cordis-include';
import { profileFile, hostPlacement } from './profile.ts';

export async function bootProfile(name: string, paths: Paths, launch: LaunchOptions) {
  const ctx = new Context();
  const file = profileFile(name, paths);
  const { patches: overlays = [], ...runtime } = launch;
  const patches = Object.freeze(overlays.map((path) => resolve(path)));
  if (runtime.interactive) Object.freeze(runtime.values);
  // Direct Loader callers can supply non-Profile entries without a filesystem anchor.
  const loader = new EntryTree(ctx, async ({ name, moduleParent = file }) => {
    const url = resolveProfileModule(name, moduleParent);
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
        try {
          await loader.close();
        } finally {
          await ctx.fiber.dispose();
        }
      }
    })());
  try {
    ctx.provide('harnessState', { paths });
    const invocation = Object.freeze({
      ...runtime,
      instanceId: runtime.interactive ? runtime.instanceId : randomUUID(),
      profile: name,
      patches,
    });
    ctx.provide('harnessLaunch', invocation);
    ctx.provide('harnessLoader', loader);
    const errors = await loader.update([
      {
        id: '@profile',
        moduleParent: file,
        name: '@catyugu/mini-harness/cordis-include',
        config: {
          file,
          patches,
          ...hostPlacement,
        },
      },
    ]);
    if (errors.size) throw new Error([...errors].map(([id, error]) => id + ': ' + String(error)).join('; '));
    if (!loader.get('@profile')?.active) throw new Error('Profile Include is inactive');
    for (const event of ['harness/ready', 'harness/start', 'harness/open'] as const) {
      if (invocation.interactive && invocation.signal.aborted) break;
      await ctx.parallel(event);
    }
  } catch (error) {
    await close().catch((cleanup: unknown) => {
      throw new AggregateError([error, cleanup], String(error) + '; cleanup failed: ' + String(cleanup));
    });
    if (error instanceof AggregateError)
      throw new Error(error.message + ': ' + error.errors.map(String).join('; '), { cause: error });
    throw error;
  }
  return { ctx, close };
}
