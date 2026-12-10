import type { Context } from 'mini-harness/cordis';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { Icon } from '@mini-harness/ui-components';

export function registerWorkspaceBadges(ctx: Context) {
  const { miniSelection: selection, miniWorkspaces: workspaces, miniSlots: slots } = ctx;
  function badge(inHeader: boolean) {
    return slots.bind(
      (_owner: SlotViewProps) => ({ hooks: { selection, workspaces }, inHeader }),
      function WorkspaceBadge({ useSelection, useWorkspaces, inHeader }) {
        const selected = useSelection((value) => value);
        const workspace = useWorkspaces((values) => values.find((item) => item.id === selected.workspaceId));
        if (!workspace || Boolean(selected.sessionId) !== inHeader) return null;
        return (
          <div className="workspace-button ui-row" title={workspace.path}>
            <Icon name="folder" />
            <small className="ui-truncate ui-meta">{workspace.path}</small>
          </div>
        );
      },
      'conversation',
    );
  }
  slots.register('header.context', badge(true), { key: 'workspace', order: -100 });
  slots.register('workspace.welcome', badge(false), { key: 'workspace', order: -100 });
}
