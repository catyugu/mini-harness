import type { Context } from 'mini-harness/cordis';
import type { ConversationPermission } from '../shared/identity.ts';
import { bindPopover, fromMarkup, scopedElements } from '@mini-harness/ui-primitives/primitives';
import { icon } from '@mini-harness/ui-primitives/icons';

function mountPolicy(ctx: Context, signal: AbortSignal) {
  const { miniConversation: control, miniComposer: model } = ctx;
  const root = fromMarkup(`<div class="tool-policy ui-row">
    <button id="permissionSelect" class="permission-select" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="permissionResults"></button>
              <div id="permissionPicker" class="ui-popover permission-picker" popover="auto">
                <div id="permissionResults" role="listbox" aria-label="Conversation permissions"></div>
                <div id="permissionActions" class="ui-stack"></div>
              </div>
  </div>`);
  const { element } = scopedElements(root);
  const permissionButton = element<'button'>('permissionSelect');
  const permissionPopup = element('permissionPicker');
  const permissionResults = element('permissionResults');
  const removePermissionActions = ctx.miniSlots.define(
    'tool-policy.actions',
    element('permissionActions'),
  );
  signal.addEventListener('abort', removePermissionActions, { once: true });
  const permissionLabels: Record<ConversationPermission, string> = {
    standard: 'Standard',
    readOnly: 'Read-only',
    fullAccess: 'Full access',
  };
  let previousPermission: ConversationPermission | undefined;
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
    const current = model.permission();
    if (current === previousPermission) return;
    previousPermission = current;
    const label = permissionLabels[current];
    permissionButton.replaceChildren(
      icon(current === 'readOnly' ? 'lock' : current === 'fullAccess' ? 'unlock' : 'shield'),
      document.createTextNode(label),
      icon('chevron'),
    );
    permissionButton.setAttribute('aria-label', 'Permissions: ' + label);
    permissionButton.title = 'Conversation permissions: ' + label;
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
          if (value === model.permission()) return;
          permissionButton.disabled = true;
          try {
            await model.setPermission(value);
          } catch (error) {
            control.report(error instanceof Error ? error : new Error(String(error)));
          } finally {
            permissionButton.disabled = false;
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


  model.subscribe(renderPermission, signal);
  control.subscribe(['session'], renderPermission, signal);
  renderPermission();
  return root;
}

export default {
  inject: ['miniConversation', 'miniComposer', 'miniSlots'],
  apply(ctx: Context) {
    ctx.effect(() => ctx.miniSlots.register('conversation.composer-leading', (signal) => mountPolicy(ctx, signal)));
  },
};
