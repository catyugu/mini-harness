import { useState } from 'react';
import type { Context } from '@mini-harness/cordis';
import { Button, Menu, useListbox } from '@mini-harness/ui-primitives';
import type { ConversationPermission } from '../index.ts';

const choices = ['normal', 'readOnly'] as const;
const descriptions = { normal: 'useEnabled', readOnly: 'hideTools' } as const;

export function registerPermissionsView(ctx: Context) {
  const permissions = ctx.miniPermissions;

  ctx.miniSlots.inject('conversation.composer-policy', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.composer-policy',
        key: 'permissions',
        inject: (sessionId) => ({
          hooks: { permissions: permissions.source(sessionId), draft: permissions.draft },
          select: (value: ConversationPermission) =>
            permissions.set(sessionId, value).catch((error) => ctx.emit('conversation/feedback', error)),
        }),
        locale: 'permissions',
      },
      function ToolAccess({ signal, scopeId: sessionId, usePermissions, useDraft, select, t }) {
        const stored = usePermissions((value) => value.data);
        const draft = useDraft((value) => value);
        const current = sessionId === undefined ? draft : stored;
        const [saving, setSaving] = useState(false);
        const { menu, trigger } = useListbox();
        const inherited = current === 'inheritedReadOnly';
        const mode = inherited ? 'readOnly' : current;
        const label = t('accessLabel', { label: t(mode ?? 'unavailable') });
        return (
          <Menu
            {...menu}
            side="top"
            label={t('toolAccess')}
            anchor={
              <Button
                variant="toolbar"
                icon={current === 'normal' ? 'unlock' : 'lock'}
                label={label}
                title={inherited ? t('inheritedLabel') : label}
                disabled={saving || mode === undefined}
                {...trigger}
              />
            }
            items={choices.map((value) => ({
              id: value,
              label: t(value),
              description: t(inherited && value === 'normal' ? 'restricted' : descriptions[value]),
              disabled: inherited,
            }))}
            selectedId={mode ?? ''}
            onSelect={async (value) => {
              if (value === mode || saving || signal.aborted) return;
              setSaving(true);
              try {
                await select(value as ConversationPermission);
              } finally {
                if (!signal.aborted) setSaving(false);
              }
            }}
          />
        );
      },
    ),
  );
}
