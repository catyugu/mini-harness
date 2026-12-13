import { contributeFrontend } from '@mini-harness/platform/modules';
import { ConfigSchema } from './index.ts';
import { defineConfig } from '@mini-harness/platform/config';
import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setup } from './server/tools.ts';

const Config = defineConfig(ConfigSchema);

const plugin: Plugin.Object = {
  Config,
  inject: ['harnessSessions', 'harnessProcess', 'harnessTools'],
  provide: ['harnessTerminal'],
  apply(ctx) {
    contributeFrontend(ctx, 'web', '@catyugu/mini-harness/client-terminal/configuration');
    return setup(ctx);
  },
};

export default plugin;
