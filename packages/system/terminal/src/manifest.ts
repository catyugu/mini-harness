import { ConfigSchema } from './shared/config.ts';
import { defineConfig } from '@mini-harness/plugin-api/configuration';
import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setup } from './server/setup.ts';

const Config = defineConfig(ConfigSchema);

const plugin: Plugin.Object = {
  Config,
  inject: ['harnessSessions', 'harnessProcess', 'harnessTools'],
  provide: ['harnessTerminal'],
  apply: setup,
};

export default plugin;
