import type { Context } from '@catyugu/mini-harness/cordis';
import { pluginEntryFiber } from '@catyugu/mini-harness/cordis-loader';
import { defineConfig } from '@mini-harness/platform/config';
import { Type, type Static } from '@mini-harness/transport/endpoint';

export const browserDeclaration = Type.Object({
  manifest: Type.String({ minLength: 1 }),
  entry: Type.String({ minLength: 1 }),
});

type BrowserDeclaration = Static<typeof browserDeclaration>;

declare module '@catyugu/mini-harness/cordis' {
  interface Events {
    'web/frontend'(id: string): BrowserDeclaration | undefined;
  }
}

export const Config = defineConfig(browserDeclaration);

export function apply(ctx: Context) {
  const fiber = pluginEntryFiber(ctx);
  ctx.on('web/frontend', (id) => {
    if (fiber.entry!.options.id === id) return fiber.effectiveConfig as BrowserDeclaration;
  });
}
