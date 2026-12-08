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
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'permission-select';
        const picker = choicePicker<ConversationPermission>(
          'Tool access',
          (mode) => {
            if (mode !== permissions.get()) void permissions.set(mode).catch(report);
          },
          signal,
          { trigger, width: 290, align: 'start' },
        );
        function render() {
          const current = permissions.get();
          const inherited = current === 'inheritedReadOnly';
          const mode = inherited ? 'readOnly' : current;
          picker.update(
            [
              {
                value: 'normal',
                label: 'Normal',
                description: inherited ? 'Restricted by a parent conversation' : 'Use enabled tools',
                disabled: inherited,
              },
              {
                value: 'readOnly',
                label: 'Read-only',
                description: 'Hide tools requiring normal access',
                disabled: inherited,
              },
            ],
            mode,
          );
          trigger.replaceChildren(
            icon(mode === 'normal' ? 'unlock' : 'lock'),
            document.createTextNode(
              mode === undefined ? 'Unavailable' : mode === 'normal' ? 'Normal' : 'Read-only',
            ),
            icon('chevron'),
          );
          if (inherited) trigger.title = 'Tool access: Read-only (parent conversation)';
        }
        permissions.subscribe(render, signal);
        render();
        return picker.node;
      },
      { key: 'permissions' },
    ),
  );
}
