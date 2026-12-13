import type { Context } from '@catyugu/mini-harness/cordis';
import { pluginEntryFiber } from '@catyugu/mini-harness/cordis-loader';
import { defineConfig } from '@mini-harness/platform/config';
import { Type, type Static } from '@mini-harness/transport/endpoint';

const schema = Type.Object({ module: Type.String({ minLength: 1 }) }, { additionalProperties: false });

declare module '@catyugu/mini-harness/cordis' {
  interface Events {
    'web/frontend'(id: string): string | undefined;
  }
}

export const Config = defineConfig(schema);

export function apply(ctx: Context) {
  const fiber = pluginEntryFiber(ctx);
  ctx.on('web/frontend', (id) => {
    if (fiber.entry!.options.id === id) return (fiber.effectiveConfig as Static<typeof schema>).module;
  });
}
