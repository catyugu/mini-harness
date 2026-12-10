import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { Context } from 'mini-harness/cordis';
import { Icon, usePopover, type FloatingOptions } from '@mini-harness/ui-components';
import type { ConversationPermission, EffectivePermission } from '@mini-harness/tool-policy/permissions';

const placement: FloatingOptions = { width: 290, prefer: 'above' };
const labels: Record<EffectivePermission, string> = {
  normal: 'Normal',
  readOnly: 'Read-only',
  inheritedReadOnly: 'Read-only',
};
const choices: readonly { value: ConversationPermission; description: string }[] = [
  { value: 'normal', description: 'Use enabled tools' },
  { value: 'readOnly', description: 'Hide tools requiring normal access' },
];

export function registerPermissionsView(ctx: Context) {
  const permissions = ctx.miniPermissions;
  const subscribe = (listener: () => void) =>
    ctx.on('conversation/mode-changed', (endpoint) => {
      if (endpoint === 'permissions') listener();
    });
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);

  ctx.miniSlots.register(
    'conversation.composer-policy',
    function ToolAccess({ signal }) {
      const current = useSyncExternalStore(subscribe, permissions.get);
      const [saving, setSaving] = useState(false);
      const { trigger, panel, show, hide, isOpen } = usePopover(signal, placement);
      const label = current === undefined ? 'Unavailable' : labels[current];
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
            aria-label={'Tool access: ' + label}
            title={inherited ? 'Tool access: Read-only (parent conversation)' : 'Tool access: ' + label}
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
            <div id="permissionResults" role="listbox" aria-label="Tool access">
              {current !== undefined &&
                choices.map(({ value, description }) => (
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
                      if (signal.aborted || saving || value === permissions.get()) return;
                      setSaving(true);
                      try {
                        await permissions.set(value).catch(report);
                      } finally {
                        if (!signal.aborted) setSaving(false);
                      }
                    }}
                  >
                    <strong>{labels[value]}</strong>
                    <small>
                      {inherited && value === 'normal' ? 'Restricted by a parent conversation' : description}
                    </small>
                  </button>
                ))}
            </div>
          </div>
        </div>
      );
    },
    { key: 'permissions' },
  );
}
