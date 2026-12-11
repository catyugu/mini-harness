import { useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import { Icon, Select } from '@mini-harness/ui-components';
import type { ConversationPermission } from '@mini-harness/tool-policy/permissions';
import type { SlotProps } from '@mini-harness/ui-slots/browser/api';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { composerIdentity } from '@mini-harness/client-conversation/browser/composer-api';

const choices = ['normal', 'readOnly'] as const;
const descriptions = { normal: 'useEnabled', readOnly: 'hideTools' } as const;

export function registerPermissionsView(ctx: Context) {
  const View = ctx.miniSlots.bind(
    (owner: Observable<SlotProps<'conversation.input.permission'>>, signal) => {
      const permissions = ctx.miniPermissions.forScope(owner.getSnapshot().scope, signal, {
        getSnapshot: () => owner.getSnapshot().workspaceId,
        subscribe: owner.subscribe,
      });
      return {
        hooks: { permissions },
        async select(mode: ConversationPermission) {
          const { scope, workspaceId } = owner.getSnapshot();
          const identity = composerIdentity(scope, workspaceId);
          try {
            await permissions.set(mode);
          } catch (error) {
            if (!signal.aborted) ctx.emit('conversation/feedback', error, identity);
          }
        },
      };
    },
    function ToolAccess({ signal, usePermissions, select, t }) {
      const current = usePermissions((value) => value);
      const [saving, setSaving] = useState(false);
      const inherited = current === 'inheritedReadOnly';
      let mode: ConversationPermission | null = null;
      if (current === 'normal' || current === 'readOnly') mode = current;
      if (inherited) mode = 'readOnly';
      const label = t(mode ?? 'unavailable');
      let hint = t('accessLabel', { label });
      if (inherited) hint = t('inheritedLabel');
      return (
        <span title={hint}>
          <Select
            signal={signal}
            label={t('accessLabel', { label })}
            value={mode}
            variant="quiet"
            disabled={current === undefined}
            busy={saving}
            options={choices.map((value) => {
              let description: 'useEnabled' | 'hideTools' | 'restricted' = descriptions[value];
              if (inherited && value === 'normal') description = 'restricted';
              return { value, label: t(value) + ' · ' + t(description), disabled: inherited };
            })}
            onChange={async (value) => {
              if (!value || signal.aborted || saving || inherited || value === current) return;
              setSaving(true);
              try {
                await select(value);
              } finally {
                if (!signal.aborted) setSaving(false);
              }
            }}
          >
            <Icon name={current === 'normal' ? 'unlock' : 'lock'} />
          </Select>
        </span>
      );
    },
    'permissions',
  );
  ctx.miniSlots.register('conversation.input.permission', View, {});
}
