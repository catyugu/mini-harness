import { ConfigSchema } from './shared/config.ts';
import { defineConfig } from '@mini-harness/plugin-api/configuration';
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
