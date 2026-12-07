import type { Context } from 'mini-harness/cordis';
import type { ConversationPermission } from '@mini-harness/conversation-execution/permissions';
import { bindPopover, fromMarkup, scopedElements } from '@mini-harness/ui-primitives/primitives';
import { icon } from '@mini-harness/ui-primitives/icons';

function setup(ctx: Context) {
  const permissions = ctx.miniPermissions;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  ctx.effect(() =>
    ctx.miniSlots.register(
      'conversation.composer-policy',
      (signal) => {
        const node = fromMarkup(`<div>
              <button id="permissionSelect" class="permission-select" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="permissionResults"></button>
              <div id="permissionPicker" class="ui-popover permission-picker" popover="auto">
                <div id="permissionResults" role="listbox" aria-label="Conversation permissions"></div>
              </div>
    </div>`);
        const { element } = scopedElements(node);
        const permissionButton = element<'button'>('permissionSelect');
        const permissionPopup = element('permissionPicker');
        const permissionResults = element('permissionResults');
        const permissionLabels: Record<ConversationPermission, string> = {
          standard: 'Standard',
          readOnly: 'Read-only',
          fullAccess: 'Full access',
        };
        let saving = false;
        const permissionOptions: Array<{ value: ConversationPermission; description: string }> = [
          {
            value: 'fullAccess',
            description: 'Run enabled tools without optional policy restrictions',
          },
          {
            value: 'standard',
            description: 'Run enabled tools with their standard policies',
          },
          { value: 'readOnly', description: 'Only tools declared read-only' },
        ];
        function renderPermission() {
          const current = permissions.get();
          permissionButton.disabled = saving || current === undefined;
          const label = current === undefined ? 'Unavailable' : permissionLabels[current];
          permissionButton.replaceChildren(
            icon(current === 'readOnly' ? 'lock' : current === 'fullAccess' ? 'unlock' : 'shield'),
            document.createTextNode(label),
            icon('chevron'),
          );
          permissionButton.setAttribute('aria-label', 'Permissions: ' + label);
          permissionButton.title = 'Conversation permissions: ' + label;
          if (current === undefined) {
            if (permissionPopup.matches(':popover-open')) permissionPopup.hidePopover();
            permissionResults.replaceChildren();
            return;
          }
          permissionResults.replaceChildren(
            ...permissionOptions.map(({ value, description }) => {
              const option = document.createElement('button');
              option.type = 'button';
              option.className = 'permission-option';
              option.setAttribute('role', 'option');
              option.setAttribute('aria-selected', String(value === current));
              const name = document.createElement('strong');
              name.textContent = permissionLabels[value];
              const details = document.createElement('small');
              details.textContent = description;
              option.append(name, details);
              option.onclick = async () => {
                permissionPopup.hidePopover();
                permissionButton.focus();
                if (saving || value === permissions.get()) return;
                saving = true;
                renderPermission();
                try {
                  await permissions.set(value);
                } catch (error) {
                  if (!signal.aborted) report(error);
                } finally {
                  saving = false;
                  if (!signal.aborted) renderPermission();
                }
              };
              return option;
            }),
          );
        }
        const openPermission = bindPopover(permissionButton, permissionPopup, signal, {
          width: 290,
          prefer: 'above',
        });
        permissionButton.onclick = () => {
          if (permissionPopup.matches(':popover-open')) permissionPopup.hidePopover();
          else {
            openPermission();
            permissionResults.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
          }
        };
        permissions.subscribe(renderPermission, signal);
        renderPermission();
        return node;
      },
      { key: 'permissions' },
    ),
  );
}

export default {
  inject: ['miniPermissions', 'miniSlots'],
  apply: setup,
};
