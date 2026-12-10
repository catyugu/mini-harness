import { useLayoutEffect, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import { Icon, usePopover, type FloatingOptions } from '@mini-harness/ui-components';
import type { ConversationPermission } from '@mini-harness/tool-policy/permissions';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';

const placement: FloatingOptions = { width: 290, prefer: 'above' };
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
      const { trigger, panel, show, hide, isOpen } = usePopover(signal, placement);
      const mode = current === 'inheritedReadOnly' ? 'readOnly' : current;
      const label = t(mode ?? 'unavailable');
      const inherited = current === 'inheritedReadOnly';
      useLayoutEffect(() => {
        if (current === undefined) hide();
      }, [current]);
      return (
        <div>
          <button
            id="permissionSelect"
            className="permission-select"
            type="button"
            ref={trigger}
            aria-haspopup="listbox"
            aria-expanded={false}
            aria-controls="permissionResults"
            aria-label={t('accessLabel', { label })}
            title={inherited ? t('inheritedLabel') : t('accessLabel', { label })}
            disabled={saving || current === undefined}
            onClick={() => {
              if (isOpen()) hide();
              else {
                show();
                panel.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
              }
            }}
          >
            <Icon name={current === 'normal' ? 'unlock' : 'lock'} />
            {label}
            <Icon name="chevron" />
          </button>
          <div id="permissionPicker" className="ui-popover permission-picker" ref={panel} popover="auto">
            <div id="permissionResults" role="listbox" aria-label={t('toolAccess')}>
              {current !== undefined &&
                choices.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className="permission-option"
                    role="option"
                    disabled={inherited}
                    aria-selected={value === (inherited ? 'readOnly' : current)}
                    onClick={async () => {
                      hide();
                      trigger.current?.focus();
                      if (signal.aborted || saving || value === current) return;
                      setSaving(true);
                      try {
                        await select(value);
                      } finally {
                        if (!signal.aborted) setSaving(false);
                      }
                    }}
                  >
                    <strong>{t(value)}</strong>
                    <small>{t(inherited && value === 'normal' ? 'restricted' : descriptions[value])}</small>
                  </button>
                ))}
            </div>
          </div>
        </div>
      );
    },
    'permissions',
  );
  ctx.miniSlots.register('conversation.composer-policy', View, { key: 'permissions' });
}
