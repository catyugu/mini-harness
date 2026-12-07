import type { Plugin } from 'mini-harness/cordis';
import { setup } from './server/setup.ts';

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
