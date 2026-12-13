import { ConfigSchema } from './shared/config.ts';
import { defineConfig } from '@mini-harness/platform/config';
import type { Context } from '@catyugu/mini-harness/cordis';

export const Config = defineConfig(ConfigSchema);

export function apply(ctx: Context) {
  ctx.on('web/theme', () => {
    const config = ctx.fiber.effectiveConfig as { appearance: 'light' | 'dark' | 'system' };
    return config.appearance;
  });
}

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-server/manifest',
    entry: '@catyugu/mini-harness/plugins/ui-theme/client',
  },
};
