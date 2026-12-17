import type { DirectorySnapshot } from '../client.ts';
import type { WorkspaceFileScope } from '@mini-harness/workspace-links/shared';
import type { FileTreePort } from '@mini-harness/workspace-links/client';
import type { RightTabsPort } from '@mini-harness/ui-layout';
import type { WorkspacesData } from '@mini-harness/workspaces/client';
import { openWorkspaceFile, previewSource } from '@mini-harness/file-preview/client';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces';
import type { Context } from '@mini-harness/cordis';
import { fileCompletion } from './completion.ts';
import { createDirectory, readDirectory, type Directory, type DirectoryResource } from './data.ts';
import { createResourceProvider } from '@mini-harness/ui-runtime';
import { en, zh } from './locale.ts';
import { registerDirectoryRows, FileTree } from './tree.tsx';
import { registerToolViews } from './tool-views.tsx';

export function setup(ctx: Context) {
  const tabs: RightTabsPort = ctx.miniTabs;
  const workspaces: WorkspacesData = ctx.miniWorkspaces;
  const files = ctx['remote.files'];
  ctx.locale.register('files', { en, zh });
  const directories = createResourceProvider(
    {
      key: ({ workspaceId, sessionId, path }: DirectoryResource) =>
        JSON.stringify([workspaceId, sessionId, path]),
      load: (resource: DirectoryResource, signal) => readDirectory(files, resource, resource.path, signal),
    },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );

  ctx.miniProjections.register('files', {
    sync(_revision, reconnect, id) {
      return directories.invalidate(({ workspaceId }) => reconnect || !id || id === workspaceId);
    },
  });
  window.addEventListener(
    'focus',
    () => {
      void directories.invalidate();
    },
    { signal: ctx.fiber.signal },
  );
  registerDirectoryRows(ctx);
  const absentSnapshot: DirectorySnapshot = { expanded: new Set(), listings: new Map() };
  const absentDirectory = { getSnapshot: () => absentSnapshot, subscribe: () => () => {} };
  const tab = tabs.register<Directory>('files.directory', {
    persistence: {
      save: ({ scope, path }) => (scope.sessionId === undefined ? path : undefined),
      restore: (data, scope) =>
        isCanonicalWorkspacePath(data)
          ? createDirectory(ctx, { workspaceId: scope }, data, directories)
          : undefined,
    },
    title: ({ path }) => (path === '.' ? { en: 'Files', zh: '文件' } : (path.split('/').at(-1) ?? path)),
  });
  ctx.miniSlots.inject('panel.tab', () =>
    ctx.miniSlots.register(
      {
        name: 'panel.tab',
        key: 'files.directory',
        inject: () => ({
          hooks: { workspaces, preview: previewSource(ctx) },
          keyedHooks: { directory: (directory: Directory | undefined) => directory ?? absentDirectory },
          refresh: (scope: string, directory: Directory) =>
            directories.invalidate(
              ({ workspaceId, sessionId, path }) =>
                workspaceId === scope &&
                sessionId === directory.scope.sessionId &&
                (directory.path === '.' || path === directory.path || path.startsWith(directory.path + '/')),
            ),
          toggle: (directory: Directory, path: string, open: boolean) => directory.toggle(path, open),
          open,
          preview: (path: string, scope: WorkspaceFileScope, signal: AbortSignal) => {
            if (!signal.aborted) openWorkspaceFile(ctx, path, scope);
          },
        }),
        locale: 'files',
      },
      function DirectoryView({
        data,
        active,
        signal,
        scope,
        useDirectory,
        useWorkspaces,
        usePreview,
        renderFactorySlot,
        refresh,
        toggle,
        open,
        preview,
        t,
      }) {
        const directory = data as Directory;
        const { path } = directory;
        const snapshot = useDirectory(active ? directory : undefined, (value) => value);
        const name =
          useWorkspaces((values) => values.find((item) => item.id === scope)?.name) ?? t('workspace');
        return (
          <FileTree
            path={path}
            name={name}
            refresh={() => refresh(scope, directory)}
            open={(path) => open(path, directory.scope)}
            t={t}
          >
            {renderFactorySlot('files.tree', {
              path,
              ...snapshot,
              canPreview: usePreview(Boolean),
              toggle: (path, open) => {
                if (!signal.aborted) toggle(directory, path, open);
              },
              preview: (path) => preview(path, directory.scope, signal),
            })}
          </FileTree>
        );
      },
    ),
  );

  function open(path: string, scope: WorkspaceFileScope) {
    path = normalizeWorkspacePath(path);
    tab.open({
      owner: scope.workspaceId,
      key: scope.sessionId === undefined ? path : '\0' + JSON.stringify([scope.sessionId, path]),
      data: createDirectory(ctx, scope, path, directories),
    });
  }
  ctx.provide('miniFileTree', { open } satisfies FileTreePort);
  tabs.contribute('files', {
    title: { en: en.workspaceFiles, zh: zh.workspaceFiles },
    iconUrl: new URL('../../icon.svg', import.meta.url).href,
    description: { en: en.browse, zh: zh.browse },
    open: (workspaceId) => open('.', { workspaceId }),
  });
  fileCompletion(ctx);
  ctx.inject(['miniSlots'], registerToolViews);
}
