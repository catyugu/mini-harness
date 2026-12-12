import { useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import { ChoicePicker, Icon } from '@mini-harness/ui-primitives';
import type { ConversationPermission } from '@mini-harness/tool-policy/permissions';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';

const choices = ['normal', 'readOnly'] as const;
const descriptions = { normal: 'useEnabled', readOnly: 'hideTools' } as const;

export function registerPermissionsView(ctx: Context) {
  const permissions = ctx.miniPermissions;
  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: { permissions },
      select: (value: ConversationPermission) =>
        permissions.set(value).catch((error) => ctx.emit('conversation/feedback', error)),
    }),
    function ToolAccess({ signal, usePermissions, select, t }) {
      const current = usePermissions((value) => value);
      const [saving, setSaving] = useState(false);
      const inherited = current === 'inheritedReadOnly';
      const mode = inherited ? 'readOnly' : current;
      const label = t('accessLabel', { label: t(mode ?? 'unavailable') });
      return (
        <ChoicePicker
          label={t('toolAccess')}
          signal={signal}
          triggerContent={<Icon name={current === 'normal' ? 'unlock' : 'lock'} />}
          triggerLabel={label}
          title={inherited ? t('inheritedLabel') : label}
          choices={choices.map((value) => ({
            value,
            label: t(value),
            description: t(inherited && value === 'normal' ? 'restricted' : descriptions[value]),
            disabled: inherited,
          }))}
          value={mode}
          disabled={saving}
          onSelect={async (value) => {
            if (value === mode || saving || signal.aborted) return;
            setSaving(true);
            try {
              await select(value);
            } finally {
              if (!signal.aborted) setSaving(false);
            }
          }}
        />
      );
    },
    'permissions',
  );
  ctx.miniSlots.register('conversation.composer-policy', View, { key: 'permissions' });
}
