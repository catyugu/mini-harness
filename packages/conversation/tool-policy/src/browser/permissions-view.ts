import type { Context } from 'mini-harness/cordis';
import type { ConversationPermission } from '../shared/permissions.ts';
import { choicePicker, icon } from '@mini-harness/ui-components';

export function registerPermissionsView(ctx: Context) {
  const permissions = ctx.miniPermissions;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  ctx.effect(() =>
    ctx.miniSlots.register(
      'conversation.composer-policy',
      (signal) => {
        const picker = choicePicker<ConversationPermission>(
          'Tool access',
          (value) => permissions.set(value).catch(report),
          signal,
          { width: 290, align: 'start' },
        );
        picker.trigger.className = 'permission-select';
        function render() {
          const current = permissions.get();
          const inherited = current === 'inheritedReadOnly';
          picker.update(
            [
              {
                value: 'normal',
                label: 'Normal',
                description: inherited ? 'Restricted by a parent conversation' : 'Use enabled tools',
                disabled: inherited,
              },
              { value: 'readOnly', label: 'Read-only', description: 'Hide tools requiring normal access' },
            ],
            inherited ? 'readOnly' : current,
          );
          picker.trigger.prepend(icon(current === 'normal' ? 'unlock' : 'lock'));
          if (inherited) picker.trigger.title = 'Tool access: Read-only (parent conversation)';
        }
        permissions.subscribe(render, signal);
        render();
        return picker.node;
      },
      { key: 'permissions' },
    ),
  );
}
