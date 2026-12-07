import type { Plugin } from 'mini-harness/cordis';
import type { PluginRecord } from '@mini-harness/sessions/log-api';
import type { ConversationPermission } from './shared/permissions.ts';

const namespace = 'tool-policy/permission';
const key = 'permission';

const plugin: Plugin.Object = {
  inject: ['harnessSessions'],
  provide: ['harnessToolPolicy', 'harnessConversationPermissions'],
  apply(ctx) {
    const sessions = ctx.harnessSessions;
    function get(id: string): ConversationPermission {
      const record = sessions.pluginRecords<ConversationPermission>(id, namespace, { key })[0];
      return record?.data === 'readOnly' ? 'readOnly' : 'normal';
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
        ctx.emit('conversation/permission-changed', affected, restricted(affected) ? 'readOnly' : 'normal');
    }
    ctx.provide('harnessConversationPermissions', { get, set });
    ctx.provide('harnessToolPolicy', (id, tool) => tool.access !== 'normal' || !restricted(id));
  },
};

export default plugin;
