import type { Context } from 'mini-harness/cordis';
import { icon } from '@mini-harness/ui-primitives/icons';

const setup = (ctx: Context) => {
  const signal = ctx.fiber.signal;
  const { miniSelection: select, miniWorkspaces: workspaces } = ctx;
  const badges = (['header.context', 'workspace.welcome'] as const).map((slot) => {
    const node = document.createElement('div');
    node.className = 'workspace-button ui-row';
    const label = document.createElement('small');
    label.className = 'ui-truncate ui-meta';
    node.append(icon('folder'), label);
    ctx.effect(() => ctx.miniSlots.register(slot, node, { order: -100 }));
    return { node, label, slot };
  });
  const update = () => {
    const selected = workspaces.get().find(({ id }) => id === select.selectedWorkspace);
    for (const { node, label, slot } of badges) {
      label.textContent = selected?.path ?? '';
      node.title = selected?.path ?? '';
      node.hidden =
        !selected || (slot === 'header.context' ? !select.activeConversation : !!select.activeConversation);
    }
  };
  select.subscribe(update, signal);
  workspaces.subscribe(update, signal);
  update();
};

export default {
  inject: ['miniSelection', 'miniWorkspaces', 'miniSlots'],
  apply: setup,
};
