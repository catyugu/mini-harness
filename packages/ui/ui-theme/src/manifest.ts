import { defineConfig } from '@mini-harness/plugin-api/configuration';
import { Type, type Static } from 'typebox';
import type { Context } from 'mini-harness/cordis';

const schema = Type.Object(
    {
      appearance: Type.Union([Type.Literal('system'), Type.Literal('light'), Type.Literal('dark')], {
        default: 'system',
      }),
    },
    { additionalProperties: false },
);

export type ThemeConfig = Static<typeof schema>;
export const Config = defineConfig(schema);

export const metadata = {
  publicConfig: ['appearance'],
  browserStyles: [
    'packages/ui/ui-theme/src/browser/style.css',
    'packages/ui/ui-theme/src/browser/foundation.css',
  ],
  browser: 'packages/ui/ui-theme/src/browser/setup.js',
};

export function apply(ctx: Context) {
  ctx.on('web/theme', () => {
    const config = ctx.fiber.effectiveConfig as ThemeConfig;
    return config.appearance;
  });
}
