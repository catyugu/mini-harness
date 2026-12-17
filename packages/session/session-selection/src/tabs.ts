import type { Context } from '@mini-harness/cordis';

import type { WorkspaceTabs } from '@mini-harness/ui-layout';
import type { WorkspacesData } from '@mini-harness/workspaces/client';

export function syncWorkspaceTabs(ctx: Context, tabs: WorkspaceTabs, workspaces: WorkspacesData) {
  const selection = ctx.miniSelection;
  const update = () => {
    tabs.selectScope(selection.selectedWorkspace);
    tabs.prune(new Set(workspaces.getSnapshot().map(({ id }) => id)));
  };
  ctx.on('selection/changed', update);
  ctx.effect(() => workspaces.subscribe(update));
  update();
}
