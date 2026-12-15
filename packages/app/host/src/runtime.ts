import { bootProfile, ensureProfile, recreateProfile, type CliValues } from '@mini-harness/profile';
import type { Paths } from '@mini-harness/platform';
import { lockInstance } from './process.ts';

export async function serve(
  paths: Paths,
  selection: { profile: string; patches: readonly string[]; template?: string; background: boolean },
  validate: () => Promise<CliValues>,
) {
  const { profile, patches, template, background } = selection;
  const controller = new AbortController();
  let phase: 'starting' | 'running' | 'stopping' = 'starting';
  let runtime: Awaited<ReturnType<typeof bootProfile>> | undefined;
  let ending: Promise<void> | undefined;
  const unlock = await lockInstance(paths.home, {
    status(operation) {
      const details: string[] = [];
      if (operation === 'status' && runtime) {
        for (const { callback } of runtime.ctx.events.listeners('harness/status')) {
          try {
            const detail = callback();
            if (detail) details.push(detail);
          } catch (error) {
            details.push('Status unavailable: ' + (error instanceof Error ? error.message : String(error)));
          }
        }
      }
      return { pid: process.pid, profile, phase, details };
    },
    shutdown,
  });
  const signal = () => shutdown();
  function close() {
    return (ending ??= (async () => {
      try {
        await runtime?.close();
      } finally {
        process.off('SIGTERM', signal);
        process.off('SIGINT', signal);
        await unlock();
      }
    })());
  }
  function shutdown(exitCode?: number) {
    if (controller.signal.aborted) return;
    if (exitCode !== undefined) process.exitCode = exitCode;
    phase = 'stopping';
    controller.abort();
    if (runtime)
      void close().catch((error: unknown) => {
        console.error('mini-harness:', error);
        process.exitCode = 1;
      });
  }
  process.on('SIGTERM', signal);
  process.on('SIGINT', signal);
  try {
    const values = await validate();
    if (controller.signal.aborted) return await close();
    if (template === undefined) ensureProfile(profile, paths);
    else recreateProfile(profile, template, paths);
    runtime = await bootProfile(profile, paths, {
      interactive: true,
      values,
      background,
      patches,
      signal: controller.signal,
      shutdown,
    });
    if (controller.signal.aborted) await close();
    else phase = 'running';
  } catch (error) {
    await close();
    throw error;
  }
}
