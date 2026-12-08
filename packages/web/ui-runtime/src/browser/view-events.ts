import type { Context, Events } from 'mini-harness/cordis';

/** Subscribe for the intersection of a mounted view and its plugin activation. */
export function onView<K extends keyof Events>(
  ctx: Context,
  signal: AbortSignal,
  name: K,
  listener: Events[K],
) {
  const lifetime = AbortSignal.any([ctx.fiber.signal, signal]);
  if (lifetime.aborted) return;
  const dispose = ctx.on(name, listener);
  lifetime.addEventListener('abort', dispose, { once: true });
}
