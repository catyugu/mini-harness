import css from '../style.module.css';
import type { Context } from '@catyugu/mini-harness/cordis';
import { FileTypeIcon } from '@mini-harness/ui-primitives';

export function registerWorkspaceBadges(ctx: Context) {
  const { miniSelection: selection, miniWorkspaces: workspaces, miniSlots: slots } = ctx;
  const inject = () => ({ hooks: { selection, workspaces } });
  for (const name of ['header.context', 'workspace.welcome'] as const) {
    slots.inject(name, () =>
      slots.register(
        {
          name,
          ...(name === 'header.context' ? { id: 'workspace' } : { key: 'workspace' }),
          order: -100,
          locale: 'conversation',
          inject,
        },
        function WorkspaceBadge({ useSelection, useWorkspaces }) {
          const selected = useSelection((value) => value);
          const workspace = useWorkspaces((values) =>
            values.find((item) => item.id === selected.workspaceId),
          );
          if (!workspace || Boolean(selected.sessionId) !== (name === 'header.context')) return null;
          return (
            <div className={css['workspace-button']!} title={workspace.path}>
              <FileTypeIcon path={workspace.path} kind="folder" />
              <small>{workspace.path}</small>
            </div>
          );
        },
      ),
    );
  }
}
