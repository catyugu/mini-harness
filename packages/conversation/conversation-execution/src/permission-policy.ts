import type { Plugin } from 'mini-harness/cordis';
import type { PluginRecord } from '@mini-harness/sessions/log-api';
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
    function permissionRecord(data: ConversationPermission): PluginRecord<ConversationPermission> {
      return { type: 'plugin-record', namespace, category: 'state', key, data };
    }
    function restricted(id: string) {
      return get(id) === 'readOnly' || sessions.ancestors(id).some((owner) => get(owner.id) === 'readOnly');
    }
    function set(id: string, permission: ConversationPermission) {
      sessions.assertAvailable(id);
      if (get(id) === permission) return;
      sessions.log(id).append(permissionRecord(permission));
      for (const affected of sessions.descendants([id]))
        ctx.emit('conversation/permission-changed', affected);
    }
    ctx.provide('harnessConversationPermissions', {
      get,
      set,
      effective: (id) => (restricted(id) ? 'readOnly' : get(id)),
      record: permissionRecord,
    });
    ctx.provide(
      'harnessToolPolicy',
      (id, tool) => !restricted(id) || tool.tags?.includes('readOnly') === true,
    );
  },
};

export default plugin;
