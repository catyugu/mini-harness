import type { WorkspaceView } from '@mini-harness/workspaces/browser/file-views';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import type { Context } from 'mini-harness/cordis';
import { fileCompletion } from './completion.ts';
import { fileTree } from './tree.ts';
import { toolRecordOwner, type ToolView } from '@mini-harness/conversation/browser/tool-record';

function setup(ctx: Context) {
  type Directory = { path: string; expanded: Set<string> };
  const tab = ctx.miniTabs.register<Directory>('files.directory', {
    persistence: {
      save: ({ path }) => path,
      restore: (data) => (isCanonicalWorkspacePath(data) ? { path: data, expanded: new Set() } : undefined),
    },
    title: ({ path }) => (path === '.' ? 'Files' : (path.split('/').at(-1) ?? path)),
    create({ path, expanded }, workspaceId, signal) {
      const scope = { workspaceId };
      return fileTree(ctx, scope, path, signal, expanded, (path) => open(path, scope));
    },
  });
  function open(path: string, { workspaceId }: WorkspaceView) {
    path = normalizeWorkspacePath(path);
    tab.open({ owner: workspaceId, key: path, data: { path, expanded: new Set() } });
  }
  ctx.provide('miniFileTree', { open });
  ctx.miniTabs.contribute('files', {
    title: 'Workspace files',
    icon: 'files',
    description: 'Browse files and folders.',
    open: (workspaceId) => open('.', { workspaceId }),
  });
  ctx.effect(() => fileCompletion(ctx));
  ctx.inject(['miniSlots', 'miniRunProjection'], (scope) => {
    const runs = scope.miniRunProjection;
    scope.effect(() =>
      scope.miniSlots.register('conversation.run-summary', (signal) => {
        const node = document.createElement('details');
        node.id = 'changedFiles';
        const summary = node.appendChild(document.createElement('summary'));
        const list = node.appendChild(document.createElement('ul'));
        function render() {
          const { run, history } = runs.get();
          const paths = new Set<string>();
          for (const entry of history?.timeline ?? []) {
            if (entry.type !== 'record' || entry.plugin !== toolRecordOwner || entry.runId !== run?.id)
              continue;
            const path = (entry.content as ToolView).details?.changedPath;
            if (typeof path === 'string') paths.add(path);
          }
          node.hidden = !paths.size;
          if (!paths.size) node.open = false;
          summary.textContent = paths.size + (paths.size === 1 ? ' file changed' : ' files changed');
          list.replaceChildren(
            ...Array.from(paths, (path) => {
              const item = document.createElement('li');
              item.textContent = path;
              return item;
            }),
          );
        }
        render();
        runs.subscribe(['run', 'history'], render, signal);
        return node;
      }),
    );
  });
}

export default {
  inject: ['harnessBrowser', 'miniProjections', 'miniTabs', 'miniComposer'],
  provide: ['miniFileTree'],
  apply: setup,
};
