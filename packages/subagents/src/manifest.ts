import { ConfigSchema } from './index.ts';
import { defineConfig } from '@mini-harness/platform/config';
import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setup } from './server/setup.ts';

/** One self-contained plugin schema. Changes to child limits are safe during active runs. */
const Config = defineConfig(ConfigSchema);

const plugin: Plugin.Object = {
  Config,
  inject: ['harnessTools', 'harnessSessions', 'harnessModels', 'harnessConversation'],
  apply: setup,
};

export default plugin;

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/client-subagents/browser-manifest',
    entry: '@catyugu/mini-harness/client-subagents/frontend/web',
  },
};
