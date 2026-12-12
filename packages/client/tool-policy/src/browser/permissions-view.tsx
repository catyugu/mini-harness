import { useState } from 'react';
import type { Context } from '@catyugu/mini-harness/cordis';
import { Button, Menu } from '@mini-harness/ui-primitives';
import type { ConversationPermission } from '@mini-harness/tool-policy/permissions';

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
      function ToolAccess({ signal, sessionId, usePermissions, useDraft, select, t }) {
        const stored = usePermissions((value) => value.data);
        const draft = useDraft((value) => value);
        const current = sessionId === undefined ? draft : stored;
        const [saving, setSaving] = useState(false);
        const [open, setOpen] = useState(false);
        const inherited = current === 'inheritedReadOnly';
        const mode = inherited ? 'readOnly' : current;
        const label = t('accessLabel', { label: t(mode ?? 'unavailable') });
        return (
          <Menu
            open={open}
            onClose={() => setOpen(false)}
            autoFocus
            role="listbox"
            side="top"
            label={t('toolAccess')}
            anchor={
              <Button
                variant="toolbar"
                icon={current === 'normal' ? 'unlock' : 'lock'}
                label={label}
                title={inherited ? t('inheritedLabel') : label}
                disabled={saving || mode === undefined}
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    setOpen(true);
                  }
                }}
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
