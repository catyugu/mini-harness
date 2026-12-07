import type { WorkspaceView } from '@mini-harness/workspaces/browser/file-views';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import type { Context } from 'mini-harness/cordis';
import { fileCompletion } from './completion.ts';
import { fileTree } from './tree.ts';
import { registerMutationRecords } from './mutation-records.ts';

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
  ctx.inject(['miniMessages', 'miniPrimitives'], registerMutationRecords);
}

export default {
  inject: ['miniSelection', 'miniWorkspaces', 'miniProjections', 'miniTabs', 'miniComposer'],
  provide: ['miniFileTree'],
  apply: setup,
};
