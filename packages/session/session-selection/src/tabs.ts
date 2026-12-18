import type { Context } from '@mini-harness/cordis';
import type { RightTabsPort } from '@mini-harness/ui-layout';
import type { WorkspacesData } from '@mini-harness/workspaces/client';
import type { SelectionPort } from './client.ts';

export function syncWorkspaceTabs(
  ctx: Pick<Context, 'effect'> & {
    miniSelection: Pick<SelectionPort, 'selectedWorkspace' | 'subscribe'>;
    miniTabs: Pick<RightTabsPort, 'selectScope' | 'prune'>;
    miniWorkspaces: Pick<WorkspacesData, 'getSnapshot' | 'subscribe'>;
  },
) {
  const { miniSelection: selection, miniTabs: tabs, miniWorkspaces: workspaces } = ctx;
  const update = () => {
    tabs.selectScope(selection.selectedWorkspace);
    tabs.prune(new Set(workspaces.getSnapshot().map(({ id }) => id)));
  };
  ctx.effect(() => selection.subscribe(update));
  ctx.effect(() => workspaces.subscribe(update));
  update();
}
