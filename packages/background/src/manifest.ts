import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { setup } from './server/setup.ts';

export const metadata: PluginInfo = {
  title: 'Background work',
  description: 'Run eligible tools independently and inspect their output.',
};

const plugin: Plugin.Object = {
  inject: [
    'harnessTasks',
    'harnessTools',
    'harnessSessions',
    'harnessConversationExecution',
    'harnessProfileScopes',
  ],
  provide: ['harnessBackground'],
  apply: setup,
};

export default plugin;
