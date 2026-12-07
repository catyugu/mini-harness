import type { Context } from 'mini-harness/cordis';
import type { ConversationPermission } from '@mini-harness/conversation-execution/permissions';
import { bindPopover, fromMarkup, scopedElements } from '@mini-harness/ui-primitives/primitives';
import { icon } from '@mini-harness/ui-primitives/icons';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';

function setup(ctx: Context) {
  const selection = ctx.miniSelection;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const draftModes = new Map<string, ConversationPermission>();
  const changes = new EventTarget();
  let persisted: { id: string; mode: ConversationPermission } | undefined;
  const path = (id: string) => '/sessions/' + encodeURIComponent(id) + '/permissions';
  const changed = () => changes.dispatchEvent(new Event('change'));
  function permission() {
    const id = selection.activeConversation;
    if (id) return persisted?.id === id ? persisted.mode : 'standard';
    const workspace = selection.selectedWorkspace;
    return (workspace && draftModes.get(workspace)) || 'standard';
  }
  async function setPermission(mode: ConversationPermission) {
    const id = selection.activeConversation;
    if (id) {
      await browserRequest(ctx, path(id), payload('PATCH', { permission: mode }));
      if (id === selection.activeConversation) persisted = { id, mode };
    } else if (selection.selectedWorkspace) {
      draftModes.set(selection.selectedWorkspace, mode);
    }
    changed();
  }
  async function refresh() {
    const id = selection.activeConversation;
    if (!id) return;
    const signal = AbortSignal.any([ctx.fiber.signal, selection.signal]);
    const mode = await browserRequest<ConversationPermission>(ctx, path(id), { signal });
    if (!signal.aborted) {
      persisted = { id, mode };
      changed();
    }
  }
  let visit: AbortSignal | undefined;
  function selected() {
    if (visit === selection.signal) return;
    const current = (visit = selection.signal);
    changed();
    void refresh().catch((error) => {
      if (current === selection.signal && error?.name !== 'AbortError') report(error);
    });
  }
  selection.subscribe(selected, ctx.fiber.signal);
  selected();
  ctx.effect(() =>
    ctx.miniProjections.register('conversation-permissions', {
      async sync(_revision, reconnect, id) {
        if (reconnect || !id || selection.activeConversation === id) await refresh();
      },
    }),
  );
  ctx.on('conversation/initialize', async (workspace, id) => {
    const mode = draftModes.get(workspace);
    if (mode && mode !== 'standard')
      await browserRequest(ctx, path(id), payload('PATCH', { permission: mode }));
    draftModes.delete(workspace);
  });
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
          const current = permission();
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
                if (value === permission()) return;
                permissionButton.disabled = true;
                await setPermission(value).catch(report);
                permissionButton.disabled = false;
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
        changes.addEventListener('change', renderPermission, { signal });
        renderPermission();
        return node;
      },
      { key: 'permissions' },
    ),
  );
}

export default {
  inject: ['miniSelection', 'miniSlots', 'miniProjections'],
  apply: setup,
};
