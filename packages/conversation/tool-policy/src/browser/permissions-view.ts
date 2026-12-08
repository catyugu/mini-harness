import type { Context } from 'mini-harness/cordis';
import type { ConversationPermission, EffectivePermission } from '../shared/permissions.ts';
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
        const permissionLabels: Record<EffectivePermission, string> = {
          normal: 'Normal',
          readOnly: 'Read-only',
          inheritedReadOnly: 'Read-only',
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
            icon(current === 'normal' ? 'unlock' : 'lock'),
            document.createTextNode(label),
            icon('chevron'),
          );
          permissionButton.setAttribute('aria-label', 'Tool access: ' + label);
          permissionButton.title =
            current === 'inheritedReadOnly'
              ? 'Tool access: Read-only (parent conversation)'
              : 'Tool access: ' + label;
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
              const inherited = current === 'inheritedReadOnly';
              option.disabled = inherited;
              option.setAttribute('aria-selected', String(value === (inherited ? 'readOnly' : current)));
              const name = document.createElement('strong');
              name.textContent = permissionLabels[value];
              const details = document.createElement('small');
              details.textContent =
                inherited && value === 'normal' ? 'Restricted by a parent conversation' : description;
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
        const unsubscribe = ctx.on('conversation/mode-changed', (endpoint) => {
          if (endpoint === 'permissions') renderPermission();
        });
        signal.addEventListener('abort', unsubscribe, { once: true });
        renderPermission();
        return node;
      },
      { key: 'permissions' },
    ),
  );
}
