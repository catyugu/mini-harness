import { contributeFrontend } from '@mini-harness/frontend-contribution';
import { ConfigSchema } from './shared.ts';
import { defineConfig } from '@mini-harness/config-schema';
import { type MessageMode } from '@mini-harness/conversation-stream';
import type { Context } from '@mini-harness/cordis';

const Config = defineConfig(ConfigSchema);

function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/sending-mode/frontend/browser');
  ctx.on('runs/default-message-mode', () => {
    const config = ctx.fiber.effectiveConfig as { messageMode: MessageMode };
    return config.messageMode;
  });
}

export default { Config, apply };
