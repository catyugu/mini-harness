import { defineConfig } from '@mini-harness/plugin-api/configuration';
import { defaultMessageMode, messageModes } from '@mini-harness/conversation-execution/stream';
import type { Context } from 'mini-harness/cordis';
import { Type, type Static } from 'typebox';

const schema = Type.Object(
  {
    messageMode: Type.Union(
      [Type.Literal(messageModes[0]), Type.Literal(messageModes[1]), Type.Literal(messageModes[2])],
      { default: defaultMessageMode },
    ),
  },
  { additionalProperties: false },
);
export type SendingModeConfig = Static<typeof schema>;
export const Config = defineConfig(schema);

export const metadata = {
  publicConfig: ['messageMode'],
  browser: 'packages/conversation/sending-mode/src/browser/setup.js',
};

export function apply(ctx: Context) {
  ctx.on('runs/default-message-mode', () => {
    const config = ctx.fiber.effectiveConfig as SendingModeConfig;
    return config.messageMode;
  });
}
