import './style.css';
import { useCallback } from 'react';
import type { WorkspaceView } from '@mini-harness/ui-workspaces/browser/route';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import type { Context } from 'mini-harness/cordis';
import { fileCompletion } from './completion.ts';
import { FileTree } from './tree.tsx';
import { readDirectory } from './directory.ts';
import { registerMutationRecords } from './mutation-records.tsx';

function setup(ctx: Context) {
  const projections = ctx.miniProjections;
  type Directory = { path: string; expanded: Set<string> };
  const tab = ctx.miniTabs.register<Directory>('files.directory', {
    persistence: {
      save: ({ path }) => path,
      restore: (data) => (isCanonicalWorkspacePath(data) ? { path: data, expanded: new Set() } : undefined),
    },
    title: ({ path }) => (path === '.' ? 'Files' : (path.split('/').at(-1) ?? path)),
    View({ data: { path, expanded }, scope, signal, active }) {
      const read = useCallback(
        (path: string, signal: AbortSignal) => readDirectory(ctx, { workspaceId: scope }, path, signal),
        [scope],
      );
      const preview = ctx.get('miniFilePreview');
      return (
        <FileTree
          projections={projections}
          read={read}
          preview={
            preview
              ? (path) => {
                  if (!signal.aborted)
                    ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId: scope, path });
                }
              : undefined
          }
          name={ctx.miniWorkspaces.find(scope)?.name ?? 'Workspace'}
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
    tab.open({ owner: workspaceId, key: path, data: { path, expanded: new Set() } });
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
