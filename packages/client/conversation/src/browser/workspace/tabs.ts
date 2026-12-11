import type { Context } from 'mini-harness/cordis';

export function syncWorkspaceTabs(ctx: Context) {
  const { miniSelection: selection, miniWorkspaces: workspaces, miniTabs: tabs } = ctx;
  const update = () => {
    tabs.selectScope(selection.selectedWorkspace, selection.getSnapshot().sessionId);
    tabs.prune(new Set(workspaces.getSnapshot().map(({ id }) => id)));
  };
  ctx.on('selection/changed', update);
  ctx.effect(() => workspaces.subscribe(update));
  update();
}
