import type { Context } from '@catyugu/mini-harness/cordis';
import { pluginEntryFiber } from '@catyugu/mini-harness/cordis-loader';
import { defineConfig } from '@mini-harness/platform/config';
import { Type, type Static } from '@mini-harness/transport/endpoint';

export const clientEndpointsSchema = Type.Array(Type.Object({ method: Type.String(), path: Type.String() }));
export const browserDeclaration = Type.Object({
  manifest: Type.String({ minLength: 1 }),
  entry: Type.String({ minLength: 1 }),
  clientEndpoints: Type.Optional(clientEndpointsSchema),
});

const bindings = Type.Object({
  manifest: Type.String({ minLength: 1 }),
  entries: Type.Record(Type.String(), Type.String({ minLength: 1 })),
});
const schema = Type.Union([browserDeclaration, bindings]);

type BrowserDeclaration = Static<typeof browserDeclaration>;

declare module '@catyugu/mini-harness/cordis' {
  interface Events {
    'web/frontend'(id: string): BrowserDeclaration | undefined;
  }
}

export const Config = defineConfig(schema);

export function apply(ctx: Context) {
  const fiber = pluginEntryFiber(ctx);
  ctx.on('web/frontend', (id) => {
    const config = fiber.effectiveConfig as Static<typeof schema>;
    if ('entries' in config) {
      if (Object.hasOwn(config.entries, id)) return { manifest: config.manifest, entry: config.entries[id]! };
    } else if (fiber.entry!.options.id === id) return config;
  });
}
