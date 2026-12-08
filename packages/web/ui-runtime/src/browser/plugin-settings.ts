import type { Context } from 'mini-harness/cordis';
import { pluginEntryFiber } from '@mini-harness/plugin-api/plugin-configuration';
import { onView } from './view-events.ts';
import { browserRequest, payload } from './http.ts';
import type { BrowserProfile } from '../shared/bootstrap.ts';

export function browserPluginId(ctx: Context) {
  return pluginEntryFiber(ctx).entry!.options.id;
}

export type BrowserPluginSettings = ReturnType<typeof browserPluginSettings>;

/** Configuration editor for the owning browser Entry. */
export function browserPluginSettings(ctx: Context) {
  const fiber = pluginEntryFiber(ctx);
  const id = fiber.entry!.options.id;
  const signal = ctx.fiber.signal;
  let saves = 0;
  // Keep this editor mounted while it acknowledges its own accepted write.
  ctx.effect(() =>
    fiber.ctx.on('internal/update', (_candidate, next) => {
      if (!saves) return next();
    }),
  );
  const current = () => fiber.effectiveConfig as Record<string, unknown>;
  return {
    get<T>(key: string): T {
      return current()[key] as T;
    },
    onUpdate(listener: () => void, signal: AbortSignal) {
      let previous = current();
      onView(ctx, signal, 'loader/settled', () => {
        const config = current();
        if (config === previous) return;
        previous = config;
        try {
          listener();
        } catch (error) {
          ctx.logger.error(error);
        }
      });
    },
    async patch(values: Record<string, unknown>) {
      saves++;
      try {
        const profile = await browserRequest<BrowserProfile>(
          ctx,
          '/settings/plugins/' + encodeURIComponent(id),
          {
            ...payload('PATCH', values),
            signal,
          },
        );
        const failures = await ctx.miniBrowserProfile.apply(profile);
        if (failures.has(id)) throw failures.get(id);
      } finally {
        saves--;
      }
    },
  };
}
