import { contributeFrontend } from '@mini-harness/platform/modules';
import { ConfigSchema } from './index.ts';
import { defineConfig } from '@mini-harness/platform/config';
import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setup } from './server/delegation.ts';

/** One self-contained plugin schema. Changes to child limits are safe during active runs. */
const Config = defineConfig(ConfigSchema);

const plugin: Plugin.Object = {
  Config,
  inject: ['harnessTools', 'harnessSessions', 'harnessModels', 'harnessConversation'],
  apply(ctx) {
    contributeFrontend(ctx, 'web', '@catyugu/mini-harness/client-subagents');
    return setup(ctx);
  },
};

export default plugin;
