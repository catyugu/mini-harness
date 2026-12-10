import { ConfigSchema } from './shared/config.ts';
import { defineConfig } from '@mini-harness/plugin-api/configuration';
import { type MessageMode } from '@mini-harness/conversation-execution/stream';
import type { Context } from 'mini-harness/cordis';

export const Config = defineConfig(ConfigSchema);

export function apply(ctx: Context) {
  ctx.on('runs/default-message-mode', () => {
    const config = ctx.fiber.effectiveConfig as { messageMode: MessageMode };
    return config.messageMode;
  });
}
