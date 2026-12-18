import { contributeFrontend } from '@mini-harness/frontend-contribution';
import { ConfigSchema } from './shared/config.ts';
import { defineConfig } from '@mini-harness/config-schema';
import type { Context } from '@mini-harness/cordis';

const Config = defineConfig(ConfigSchema);

function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/ui-theme/frontend/browser');
  ctx.on('web/theme', () => {
    const config = ctx.fiber.effectiveConfig as { appearance: 'light' | 'dark' | 'system' };
    return config.appearance;
  });
}

export default { Config, apply };
