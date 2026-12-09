import { DomainError } from '@mini-harness/platform/errors';
import type { Plugin } from 'mini-harness/cordis';
import type { PluginRecord } from '@mini-harness/sessions/log-api';
import type { ConversationPermission, EffectivePermission } from './shared/permissions.ts';

const namespace = 'tool-policy/permission';
const key = 'permission';

const plugin: Plugin.Object = {
  inject: ['harnessSessions'],
  provide: ['harnessToolPolicy', 'harnessConversationPermissions'],
  apply(ctx) {
    const sessions = ctx.harnessSessions;
    function get(id: string): ConversationPermission {
      return sessions.pluginRecords<ConversationPermission>(id, namespace, { key })[0]?.data ?? 'normal';
    }
    function permissionRecord(data: ConversationPermission): PluginRecord<ConversationPermission> {
      return { type: 'plugin-record', namespace, category: 'state', key, data };
    }
    ctx.on('session/initialize', (_session, records, options) => {
      if (!options.has('permissions')) return;
      const permission = options.get('permissions');
      options.delete('permissions');
      if (permission !== 'normal' && permission !== 'readOnly')
        throw new DomainError('invalid_input', 'Choose Normal or Read-only tool access');
      if (permission === 'readOnly') records.push(permissionRecord(permission));
    });
    function effective(id: string): EffectivePermission {
      return sessions.ancestors(id).some((owner) => get(owner.id) === 'readOnly')
        ? 'inheritedReadOnly'
        : get(id);
    }
    function set(id: string, permission: ConversationPermission) {
      sessions.assertAvailable(id);
      if (permission === 'normal' && effective(id) === 'inheritedReadOnly')
        throw new DomainError('conflict', 'Tool access is restricted by a parent conversation');
      if (get(id) === permission) return;
      sessions.log(id).append(permissionRecord(permission));
      for (const affected of sessions.descendants([id]))
        void ctx
          .parallel(
            'conversation/permission-changed',
            affected,
            effective(affected) === 'normal' ? 'normal' : 'readOnly',
          )
          .catch((error) => ctx.logger.error(error));
    }
    ctx.provide('harnessConversationPermissions', { get, effective, set });
    ctx.provide('harnessToolPolicy', (id, tool) => tool.access === 'always' || effective(id) === 'normal');
  },
};

export default plugin;
