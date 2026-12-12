import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setup } from './server/setup.ts';

const plugin: Plugin.Object = {
  inject: ['harnessTasks', 'harnessTools', 'harnessSessions', 'harnessConversation', 'harnessProfileScopes'],
  provide: ['harnessBackground'],
  apply: setup,
};

export default plugin;
