import { ConfigSchema } from './index.ts';
import { defineConfig } from '@mini-harness/platform/config';
import { type MessageMode } from '@mini-harness/conversation/stream';
import type { Context } from '@catyugu/mini-harness/cordis';

export const Config = defineConfig(ConfigSchema);

export function apply(ctx: Context) {
  ctx.on('runs/default-message-mode', () => {
    const config = ctx.fiber.effectiveConfig as { messageMode: MessageMode };
    return config.messageMode;
  });
}

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-server/manifest',
    entry: '@catyugu/mini-harness/plugins/conversation-sending-mode/client',
  },
};
