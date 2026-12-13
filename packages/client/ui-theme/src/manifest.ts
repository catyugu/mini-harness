import { contributeFrontend } from '@mini-harness/platform/modules';
import { ConfigSchema } from './shared/config.ts';
import { defineConfig } from '@mini-harness/platform/config';
import type { Context } from '@catyugu/mini-harness/cordis';

export const Config = defineConfig(ConfigSchema);

export function apply(ctx: Context) {
  contributeFrontend(ctx, 'web', '@catyugu/mini-harness/ui-theme');
  ctx.on('web/theme', () => {
    const config = ctx.fiber.effectiveConfig as { appearance: 'light' | 'dark' | 'system' };
    return config.appearance;
  });
}
