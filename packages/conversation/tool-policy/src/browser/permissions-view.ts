import type { Context } from 'mini-harness/cordis';
import type { ConversationPermission } from '../shared/permissions.ts';
import { bindPopover, fromMarkup, scopedElements } from '@mini-harness/ui-components';
import { icon } from '@mini-harness/ui-components';

export function registerPermissionsView(ctx: Context) {
  const permissions = ctx.miniPermissions;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  ctx.effect(() =>
    ctx.miniSlots.register(
      'conversation.composer-policy',
      (signal) => {
        const node = fromMarkup(`<div>
              <button id="permissionSelect" class="permission-select" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="permissionResults"></button>
              <div id="permissionPicker" class="ui-popover permission-picker" popover="auto">
                <div id="permissionResults" role="listbox" aria-label="Tool access"></div>
              </div>
    </div>`);
        const { element } = scopedElements(node);
        const permissionButton = element<'button'>('permissionSelect');
        const permissionPopup = element('permissionPicker');
        const permissionResults = element('permissionResults');
        const permissionLabels: Record<ConversationPermission, string> = {
          normal: 'Normal',
          readOnly: 'Read-only',
        };
        let saving = false;
        const permissionOptions: Array<{ value: ConversationPermission; description: string }> = [
          { value: 'normal', description: 'Use enabled tools' },
          { value: 'readOnly', description: 'Hide tools requiring normal access' },
        ];
        function renderPermission() {
          const current = permissions.get();
          permissionButton.disabled = saving || current === undefined;
          const label = current === undefined ? 'Unavailable' : permissionLabels[current];
          permissionButton.replaceChildren(
            icon(current === 'readOnly' ? 'lock' : 'unlock'),
            document.createTextNode(label),
            icon('chevron'),
          );
          permissionButton.setAttribute('aria-label', 'Tool access: ' + label);
          permissionButton.title = 'Tool access: ' + label;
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
                  await permissions.set(value).catch(report);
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
