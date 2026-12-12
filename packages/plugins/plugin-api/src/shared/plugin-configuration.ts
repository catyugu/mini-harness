import type { Context, Fiber } from '@catyugu/mini-harness/cordis';
export function entryFiber(ctx: Context) {
  for (let fiber = ctx.fiber; fiber.runtime; fiber = fiber.parent.fiber) {
    if (fiber.entry) return fiber;
  }
}

export function pluginEntryFiber(ctx: Context): Fiber {
  const fiber = entryFiber(ctx);
  if (fiber) return fiber;
  throw new Error('Plugin configuration requires a Loader entry');
}
