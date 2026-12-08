import type { WorkspaceView } from '@mini-harness/workspaces/browser/file-views';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import type { Context } from 'mini-harness/cordis';
import { fileCompletion } from './completion.ts';
import { FileTree, createExpansion } from './tree.tsx';
import { registerMutationRecords } from './mutation-records.tsx';

function setup(ctx: Context) {
  type Directory = { path: string; expanded: ReturnType<typeof createExpansion> };
  const tab = ctx.miniTabs.register<Directory>('files.directory', {
    persistence: {
      save: ({ path }) => path,
      restore: (data) =>
        isCanonicalWorkspacePath(data) ? { path: data, expanded: createExpansion() } : undefined,
    },
    title: ({ path }) => (path === '.' ? 'Files' : (path.split('/').at(-1) ?? path)),
    View({ data: { path, expanded }, scope, signal, active }) {
      return (
        <FileTree
          ctx={ctx}
          workspaceId={scope}
          path={path}
          signal={signal}
          expanded={expanded}
          active={active}
          open={(path) => open(path, { workspaceId: scope })}
        />
      );
    },
  });
  function open(path: string, { workspaceId }: WorkspaceView) {
    path = normalizeWorkspacePath(path);
    tab.open({ owner: workspaceId, key: path, data: { path, expanded: createExpansion() } });
  }
  ctx.provide('miniFileTree', { open });
  ctx.miniTabs.contribute('files', {
    title: 'Workspace files',
    icon: 'files',
    description: 'Browse files and folders.',
    open: (workspaceId) => open('.', { workspaceId }),
  });
  fileCompletion(ctx);
  ctx.inject(['miniMessages'], registerMutationRecords);
}

export default {
  inject: ['miniSelection', 'miniWorkspaces', 'miniProjections', 'miniTabs', 'miniComposer'],
  provide: ['miniFileTree'],
  apply: setup,
};
