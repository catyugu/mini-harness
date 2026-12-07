import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { setup } from '../server/setup.ts';

export const metadata: PluginInfo = {
  title: 'Conversation state',
  description: 'Selection and run projection',
  browser: 'packages/conversation/conversation/src/browser/conversation/state-setup.js',
};

export default {
  inject: ['harnessChanges', 'harnessSessions', 'harnessConversationExecution', 'harnessRoutes'],
  apply: setup,
} satisfies Plugin.Object;
