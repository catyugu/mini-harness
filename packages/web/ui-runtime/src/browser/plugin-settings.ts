import { sameData, type Context } from 'mini-harness/cordis';
import { pluginEntryFiber } from '@mini-harness/plugin-api/plugin-configuration';
import { browserRequest, payload } from './http.ts';
import type { BrowserProfile } from '../shared/bootstrap.ts';

export function browserPluginId(ctx: Context) {
  return pluginEntryFiber(ctx).entry!.options.id;
}

export type BrowserPluginSettings<C extends object> = ReturnType<typeof browserPluginSettings<C>>;

/** Configuration editor for the owning browser Entry. */
export function browserPluginSettings<C extends object>(ctx: Context) {
  const fiber = pluginEntryFiber(ctx);
  const id = fiber.entry!.options.id;
  const signal = ctx.fiber.signal;
  // Only an update matching a submitted configuration may retain the editor.
  const current = () => fiber.effectiveConfig as Readonly<C>;
  const submitted = new Set<Readonly<C>>();
  ctx.effect(() =>
    fiber.ctx.on('internal/update', (candidate, next) => {
      if (![...submitted].some((config) => sameData(config, candidate))) return next();
    }),
  );
  return {
    get: current,
    subscribe(listener: () => void) {
      let previous = current();
      return ctx.on('loader/settled', () => {
        const config = current();
        if (config === previous) return;
        previous = config;
        listener();
      });
    },
    async patch(values: Partial<C>) {
      const expected = { ...current(), ...values };
      submitted.add(expected);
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
        submitted.delete(expected);
      }
    },
  };
}
