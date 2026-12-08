import { useSyncExternalStore } from 'react';
import type { Context } from 'mini-harness/cordis';
import { Icon } from '@mini-harness/ui-components';

export function registerWorkspaceBadges(ctx: Context) {
  const { miniSelection: selection, miniWorkspaces: workspaces, miniSlots: slots } = ctx;
  const readWorkspace = () => workspaces.find(selection.selectedWorkspace ?? '');
  const subscribe = (listener: () => void) => {
    const removeSelection = ctx.on('selection/changed', listener);
    const removeWorkspace = workspaces.subscribe(listener, ctx.fiber.signal);
    return () => {
      removeSelection();
      removeWorkspace();
    };
  };
  const hasConversation = () => Boolean(selection.activeConversation);

  function WorkspaceBadge({ inHeader }: { inHeader: boolean }) {
    const workspace = useSyncExternalStore(subscribe, readWorkspace);
    const conversation = useSyncExternalStore(subscribe, hasConversation);
    if (!workspace || conversation !== inHeader) return null;
    return (
      <div className="workspace-button ui-row" title={workspace.path}>
        <Icon name="folder" />
        <small className="ui-truncate ui-meta">{workspace.path}</small>
      </div>
    );
  }
  slots.registerView('header.context', () => <WorkspaceBadge inHeader />, { key: 'workspace', order: -100 });
  slots.registerView('workspace.welcome', () => <WorkspaceBadge inHeader={false} />, {
    key: 'workspace',
    order: -100,
  });
}
