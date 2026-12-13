import { ConfigSchema } from './index.ts';
import { defineConfig } from '@mini-harness/platform/config';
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

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/client-terminal/browser-manifest',
    entry: '@catyugu/mini-harness/client-terminal/frontend/web/terminal',
  },
};
