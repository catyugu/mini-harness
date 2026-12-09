import { defineConfig } from '@mini-harness/plugin-api/configuration';
import { Type } from 'typebox';
import type { Context } from 'mini-harness/cordis';

export const Config = defineConfig(
  Type.Object(
    {
      appearance: Type.Union([Type.Literal('system'), Type.Literal('light'), Type.Literal('dark')], {
        default: 'system',
      }),
    },
    { additionalProperties: false },
  ),
);

export const metadata = {
  publicConfig: ['appearance'],
  browserStyles: [
    'packages/client/ui-theme/src/browser/style.css',
    'packages/client/ui-theme/src/browser/foundation.css',
  ],
  browser: 'packages/client/ui-theme/src/browser/setup.js',
};

export function apply(ctx: Context) {
  ctx.on('web/theme', () => {
    const config = ctx.fiber.effectiveConfig as { appearance: 'light' | 'dark' | 'system' };
    return config.appearance;
  });
}
