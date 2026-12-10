import type { Context } from 'mini-harness/cordis';
import { pluginEntryFiber } from '@mini-harness/plugin-api/plugin-configuration';
import { browserRequest, payload } from './http.ts';
import type { BrowserProfile } from '@mini-harness/transport/client-bootstrap';

export function browserPluginId(ctx: Context) {
  return pluginEntryFiber(ctx).entry!.options.id;
}

export type BrowserPluginSettings = ReturnType<typeof browserPluginSettings>;

/** Configuration editor for the owning browser Entry. */
export function browserPluginSettings(ctx: Context, module?: string) {
  const fiber = pluginEntryFiber(ctx);
  const clientId = fiber.entry!.options.id;
  const owner = () => {
    if (module === undefined) return clientId;
    const matches = Object.entries(ctx.miniBrowserProfile.settings()).filter(
      ([, entry]) => entry.name === module,
    );
    if (matches.length !== 1) throw new Error('Expected one active configuration owner: ' + module);
    return matches[0]![0];
  };
  const id = owner();
  const signal = ctx.fiber.signal;
  let saves = 0;
  // Keep this editor mounted while it acknowledges its own accepted write.
  if (module === undefined)
    ctx.effect(() =>
      fiber.ctx.on('internal/update', (_candidate, next) => {
        if (!saves) return next();
      }),
    );
  const current = () => {
    if (module === undefined) return fiber.effectiveConfig as Record<string, unknown>;
    const config = ctx.miniBrowserProfile.settings()[owner()];
    if (!config) throw new Error('Configuration is unavailable: ' + module);
    return config.config;
  };
  return {
    id,
    read<T>(): T {
      return current() as T;
    },
    get<T>(key: string): T {
      return current()[key] as T;
    },
    subscribe(listener: () => void) {
      let previous = current();
      return ctx.on('loader/settled', () => {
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
          '/settings/plugins/' + encodeURIComponent(owner()),
          {
            ...payload('PATCH', values),
            signal,
          },
        );
        const failures = await ctx.miniBrowserProfile.apply(profile);
        if (failures.has(clientId)) throw failures.get(clientId);
      } finally {
        saves--;
      }
    },
  };
}
