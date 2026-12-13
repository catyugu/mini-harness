import { contributeFrontend } from '@mini-harness/platform/modules';
import { ConfigSchema } from './index.ts';
import { defineConfig } from '@mini-harness/platform/config';
import { type MessageMode } from '@mini-harness/conversation/stream';
import type { Context } from '@catyugu/mini-harness/cordis';

export const Config = defineConfig(ConfigSchema);

export function apply(ctx: Context) {
  contributeFrontend(ctx, 'web', '@catyugu/mini-harness/client-sending-mode');
  ctx.on('runs/default-message-mode', () => {
    const config = ctx.fiber.effectiveConfig as { messageMode: MessageMode };
    return config.messageMode;
  });
}
