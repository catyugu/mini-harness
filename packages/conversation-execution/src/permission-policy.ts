import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { HttpError } from '@mini-harness/transport/routes';
import type { ConversationPermission } from './shared/permissions.ts';

export const metadata: PluginInfo = {
  title: 'Conversation tool policy',
  description: 'Select tools according to the conversation mode',
  browser: 'packages/conversation/src/browser/permissions.js',
  browserStyles: ['packages/conversation/src/browser/permissions.css'],
};

const namespace = 'tool-policy/permission';
const key = 'permission';

const plugin: Plugin.Object = {
  inject: ['harnessSessions'],
  provide: ['harnessToolPolicy', 'harnessConversationPermissions'],
  apply(ctx) {
    const sessions = ctx.harnessSessions;
    ctx.inject(['harnessChanges'], (web) => {
      web.effect(() => web.harnessChanges.register('conversation-permissions'));
    });
    function get(id: string) {
      return sessions.pluginRecords<ConversationPermission>(id, namespace, { key })[0]?.data ?? 'standard';
    }
    function set(id: string, permission: ConversationPermission) {
      sessions.assertAvailable(id);
      if (get(id) === permission) return;
      sessions.log(id).append({ type: 'plugin-record', namespace, scope: 'session', key, data: permission });
      ctx.emit('conversation/permission-changed', id);
      ctx.get('harnessChanges')?.invalidate('conversation-permissions', id);
    }
    ctx.provide('harnessConversationPermissions', { get, set });
    ctx.provide('harnessToolPolicy', (id, tool) => {
      for (
        let record = sessions.get(id);
        record;
        record = record.parentId ? sessions.get(record.parentId) : undefined
      ) {
        if (get(record.id) === 'readOnly') return tool.tags?.includes('readOnly') === true;
      }
      return true;
    });
    ctx.inject(['harnessRoutes'], (web) => {
      web.effect(() =>
        web.harnessRoutes.register('GET', '/api/sessions/:id/permissions', ({ params }) => {
          sessions.assertAvailable(params.id);
          return get(params.id);
        }),
      );
      web.effect(() =>
        web.harnessRoutes.register('PATCH', '/api/sessions/:id/permissions', async ({ params, body }) => {
          const permission = (await body())?.permission;
          if (permission !== 'standard' && permission !== 'readOnly' && permission !== 'fullAccess')
            throw new HttpError('invalid_input', 'Choose Standard, Read-only or Full access permission');
          set(params.id, permission);
          return permission;
        }),
      );
    });
  },
};

export default plugin;
