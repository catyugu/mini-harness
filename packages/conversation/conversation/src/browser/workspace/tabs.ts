import type { Context } from 'mini-harness/cordis';

export function syncWorkspaceTabs(ctx: Context) {
  const { miniSelection: selection, miniWorkspaces: workspaces, miniTabs: tabs } = ctx;
  const signal = ctx.fiber.signal;
  const update = () => {
    tabs.selectScope(selection.selectedWorkspace);
    tabs.prune(new Set(workspaces.get().map(({ id }) => id)));
  };
  selection.subscribe(update, signal);
  workspaces.subscribe(update, signal);
  update();
}
