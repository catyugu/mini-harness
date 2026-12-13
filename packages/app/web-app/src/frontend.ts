import type {} from '@mini-harness/platform/modules';
import type { Context } from '@catyugu/mini-harness/cordis';
import { pluginEntryFiber } from '@catyugu/mini-harness/cordis-loader';
import { defineConfig } from '@mini-harness/platform/config';
import { Type, type Static } from '@mini-harness/transport/endpoint';

const schema = Type.Object({ module: Type.String({ minLength: 1 }) }, { additionalProperties: false });

export const Config = defineConfig(schema);

export function apply(ctx: Context) {
  const fiber = pluginEntryFiber(ctx);
  ctx.on('runtime/frontend', (entry, platform) => {
    if (entry !== fiber.entry || platform !== 'web') return;
    return { module: (fiber.effectiveConfig as Static<typeof schema>).module };
  });
}
