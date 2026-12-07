import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { setup } from '../server/setup.ts';

export const metadata: PluginInfo = {
  title: 'Conversation replay',
  description: 'History snapshots and run event replay',
};

export default {
  inject: ['harnessChanges', 'harnessSessions', 'harnessConversationExecution', 'harnessRoutes'],
  apply: setup,
} satisfies Plugin.Object;
