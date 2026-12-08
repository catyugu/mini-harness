import type { Context, Fiber } from 'mini-harness/cordis';
function hasEntry(fiber: Fiber): fiber is Fiber & { entry: NonNullable<Fiber['entry']> } {
  return fiber.entry !== undefined;
}

export function entryFiber(ctx: Context) {
  for (let fiber = ctx.fiber; fiber.runtime; fiber = fiber.parent.fiber) {
    if (hasEntry(fiber)) return fiber;
  }
}

export function pluginEntryFiber(ctx: Context) {
  const fiber = entryFiber(ctx);
  if (fiber) return fiber;
  throw new Error('Plugin configuration requires a Loader entry');
}
