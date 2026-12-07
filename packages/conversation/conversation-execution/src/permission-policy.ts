import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import type { ConversationPermission } from './shared/permissions.ts';

export const metadata: PluginInfo = {
  title: 'Conversation tool policy',
  description: 'Select tools according to the conversation mode',
};

const namespace = 'tool-policy/permission';
const key = 'permission';

const plugin: Plugin.Object = {
  inject: ['harnessSessions'],
  provide: ['harnessToolPolicy', 'harnessConversationPermissions'],
  apply(ctx) {
    const sessions = ctx.harnessSessions;
    function get(id: string) {
      return sessions.pluginRecords<ConversationPermission>(id, namespace, { key })[0]?.data ?? 'standard';
    }
    function set(id: string, permission: ConversationPermission) {
      sessions.assertAvailable(id);
      if (get(id) === permission) return;
      sessions.log(id).append({ type: 'plugin-record', namespace, scope: 'session', key, data: permission });
      ctx.emit('conversation/permission-changed', id);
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
  },
};

export default plugin;
