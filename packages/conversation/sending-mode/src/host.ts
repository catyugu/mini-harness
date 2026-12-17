import { contributeFrontend } from '@mini-harness/frontend-contribution';
import { ConfigSchema } from './index.ts';
import { defineConfig } from '@mini-harness/plugin-config';
import { type MessageMode } from '@mini-harness/conversation-stream';
import type { Context } from '@mini-harness/cordis';

export const Config = defineConfig(ConfigSchema);

export function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/sending-mode/frontend/browser');
  ctx.on('runs/default-message-mode', () => {
    const config = ctx.fiber.effectiveConfig as { messageMode: MessageMode };
    return config.messageMode;
  });
}
