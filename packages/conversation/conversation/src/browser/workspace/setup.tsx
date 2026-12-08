import { useCallback } from 'react';
import type { Context } from 'mini-harness/cordis';
import { Icon, icon } from '@mini-harness/ui-components';
import { onView } from '@mini-harness/ui-runtime/view-events';
import { useViewStore } from '@mini-harness/ui-runtime/use-view-store';

function WelcomeWorkspace({ ctx }: { ctx: Context }) {
  const { miniSelection: select, miniWorkspaces: workspaces } = ctx;
  const subscribe = useCallback(
    (listener: () => void, signal: AbortSignal) => {
      onView(ctx, signal, 'selection/changed', listener);
      workspaces.subscribe(listener, signal);
    },
    [ctx, workspaces],
  );
  const path = useViewStore(
    subscribe,
    () => (!select.activeConversation && workspaces.find(select.selectedWorkspace ?? '')?.path) || '',
  );
  return (
    <div className="workspace-button ui-row" title={path} hidden={!path}>
      <Icon name="folder" />
      <small className="ui-truncate ui-meta">{path}</small>
    </div>
  );
}

export function registerWorkspaceBadges(ctx: Context) {
  const { miniSelection: select, miniWorkspaces: workspaces } = ctx;
  ctx.miniSlots.register('workspace.welcome', <WelcomeWorkspace ctx={ctx} />, { order: -100 });
  const node = document.createElement('div');
  node.className = 'workspace-button ui-row';
  const label = document.createElement('small');
  label.className = 'ui-truncate ui-meta';
  node.append(icon('folder'), label);
  ctx.miniSlots.register('header.context', node, { order: -100 });
  const update = () => {
    const selected = workspaces.get().find(({ id }) => id === select.selectedWorkspace);
    label.textContent = selected?.path ?? '';
    node.title = selected?.path ?? '';
    node.hidden = !selected || !select.activeConversation;
  };
  ctx.on('selection/changed', update);
  workspaces.subscribe(update, ctx.fiber.signal);
  update();
}
