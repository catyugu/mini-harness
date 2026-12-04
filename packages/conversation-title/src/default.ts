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
    const listener = (event: Event) => {
      const { id, entryId, acknowledges } = (event as CustomEvent).detail;
      if (!acknowledges || sessions.get(id)?.title !== 'New conversation') return;
      try {
        const title = firstInputText(sessions, id, entryId);
        if (title) sessions.rename(id, title, 'auto');
      } catch (error) {
        ctx.logger.warn('Could not name conversation: %s', String(error));
      }
    };
    ctx.effect(() => {
      sessions.events.addEventListener('change', listener);
      return () => sessions.events.removeEventListener('change', listener);
    });
  },
};

export default plugin;
