import { defineConfig } from '@mini-harness/plugin-api/configuration';
import {
  defaultMessageMode,
  messageModes,
  type MessageMode,
} from '@mini-harness/conversation-execution/stream';
import type { Context } from 'mini-harness/cordis';
import { Type } from 'typebox';

export const Config = defineConfig(
  Type.Object(
    {
      messageMode: Type.Union(
        messageModes.map((mode) => Type.Literal(mode)),
        { default: defaultMessageMode },
      ),
    },
    { additionalProperties: false },
  ),
);

export const metadata = {
  publicConfig: ['messageMode'],
  title: 'Sending mode',
  description: 'Choose how input is delivered during a conversation run',
  browser: 'packages/conversation/conversation/src/browser/conversation/sending-mode.js',
};

export function apply(ctx: Context) {
  ctx.on('runs/default-message-mode', () => {
    const config = ctx.fiber.effectiveConfig as { messageMode: MessageMode };
    return config.messageMode;
  });
}
