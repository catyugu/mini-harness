import type { AcceptedInput } from '@mini-harness/conversation-execution/api';
import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { firstInputText } from './input.ts';

export const metadata: PluginInfo = {
  title: 'Conversation Titles',
  description: 'Name conversations after their first user input.',
};

const plugin: Plugin.Object = {
  inject: ['harnessSessions'],
  apply(ctx) {
    const sessions = ctx.harnessSessions;
    ctx.on('runs/input-accepted', (event: AcceptedInput) => {
      if (event.source !== 'user') return;
      const { sessionId, inputEntryId } = event;
      if (sessions.get(sessionId)?.title !== 'New conversation') return;
      const title = firstInputText(sessions, sessionId, inputEntryId);
      if (title) sessions.rename(sessionId, title, 'auto');
    });
  },
};

export default plugin;
