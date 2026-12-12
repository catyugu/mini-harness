import type { Context } from '@catyugu/mini-harness/cordis';

export function syncWorkspaceTabs(ctx: Context) {
  const { miniSelection: selection, miniWorkspaces: workspaces, miniTabs: tabs } = ctx;
  const update = () => {
    tabs.selectScope(selection.selectedWorkspace);
    tabs.prune(new Set(workspaces.getSnapshot().map(({ id }) => id)));
  };
  ctx.on('selection/changed', update);
  ctx.effect(() => workspaces.subscribe(update));
  update();
}
