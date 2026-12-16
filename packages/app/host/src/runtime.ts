import { bootProfile, ensureProfile, recreateProfile, type CliValues } from '@mini-harness/profile';
import type { Paths } from '@mini-harness/platform';
import { randomUUID } from 'node:crypto';
import { register } from './process.ts';

export async function serve(
  paths: Paths,
  selection: { profile: string; patches: readonly string[]; template?: string; detachedId?: string },
  validate: (requireOffline: () => void) => Promise<CliValues | undefined>,
) {
  const { profile, patches, template, detachedId } = selection;
  const id = detachedId ?? randomUUID();
  const controller = new AbortController();
  let phase: 'starting' | 'running' | 'stopping' = 'starting';
  let runtime: Awaited<ReturnType<typeof bootProfile>> | undefined;
  let ending: Promise<void> | undefined;
  const registration = await register(
    paths.home,
    id,
    {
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
        return { id, pid: process.pid, profile, phase, details };
      },
      shutdown,
    },
    async (requireOffline) => {
      const values = await validate(requireOffline);
      if (!values) return;
      if (template === undefined) ensureProfile(profile, paths);
      else {
        requireOffline();
        recreateProfile(profile, template, paths);
      }
      return values;
    },
  );
  if (!registration) return;
  const { close: closeRegistration } = registration;
  const signal = () => shutdown();
  function close() {
    return (ending ??= (async () => {
      try {
        await runtime?.close();
      } finally {
        process.off('SIGTERM', signal);
        process.off('SIGINT', signal);
        await closeRegistration();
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
    runtime = await bootProfile(profile, paths, {
      interactive: true,
      instanceId: id,
      values: registration.values,
      background: detachedId !== undefined,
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
