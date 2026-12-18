import type { DirectorySnapshot } from '../client.ts';
import type { WorkspaceFile } from '@mini-harness/workspaces/shared';
import type { RightTabsPort } from '@mini-harness/ui-layout';
import type { WorkspacesData } from '@mini-harness/workspaces/client';
import type { FilePreviewPort } from '@mini-harness/file-preview/client';
import {
  isCanonicalWorkspacePath,
  normalizeWorkspacePath,
  workspaceFileKey,
} from '@mini-harness/workspaces/shared';
import type { Context } from '@mini-harness/cordis';
import { fileCompletion } from './completion.ts';
import { createDirectory, readDirectory, type Directory } from './data.ts';
import { createBinding, createResourceProvider } from '@mini-harness/ui-runtime';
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
      key: workspaceFileKey,
      load: (resource, signal) => readDirectory(files, resource, signal),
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
      save: ({ file }) => (file.sessionId === undefined ? file.path : undefined),
      restore: (data, scope) =>
        isCanonicalWorkspacePath(data)
          ? createDirectory(ctx, { workspaceId: scope, path: data }, directories)
          : undefined,
    },
    title: ({ file: { path } }) =>
      path === '.' ? { en: 'Files', zh: '文件' } : (path.split('/').at(-1) ?? path),
  });
  const preview = createBinding<FilePreviewPort>(ctx.fiber.signal);
  ctx.inject(['miniFilePreview'], (scope) => preview.bind(scope.miniFilePreview));
  ctx.miniSlots.inject('panel.tab', () =>
    ctx.miniSlots.register(
      {
        name: 'panel.tab',
        key: 'files.directory',
        inject: () => ({
          hooks: { workspaces, canPreview: preview },
          keyedHooks: { directory: (directory: Directory | undefined) => directory ?? absentDirectory },
          open,
          preview(file: WorkspaceFile, signal: AbortSignal) {
            if (!signal.aborted) preview.getSnapshot()?.open({ ...file, kind: 'workspace' });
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
        useCanPreview,
        renderFactorySlot,
        open,
        preview,
        t,
      }) {
        const directory = data as Directory;
        const { file } = directory;
        const { path } = file;
        const snapshot = useDirectory(active ? directory : undefined, (value) => value);
        const name =
          useWorkspaces((values) => values.find((item) => item.id === scope)?.name) ?? t('workspace');
        return (
          <FileTree
            path={path}
            name={name}
            refresh={directory.refresh}
            open={(path) => open({ ...file, path })}
            t={t}
          >
            {renderFactorySlot('files.tree', {
              path,
              ...snapshot,
              canPreview: useCanPreview(Boolean),
              toggle: (path, open) => {
                if (!signal.aborted) directory.toggle(path, open);
              },
              preview: (path) => preview({ ...file, path }, signal),
            })}
          </FileTree>
        );
      },
    ),
  );

  function open(resource: WorkspaceFile) {
    const file = { ...resource, path: normalizeWorkspacePath(resource.path) };
    tab.open({
      owner: file.workspaceId,
      key: file.sessionId === undefined ? file.path : '\0' + workspaceFileKey(file),
      data: createDirectory(ctx, file, directories),
    });
  }
  ctx.provide('miniFileTree', { open });
  tabs.contribute('files', {
    title: { en: en.workspaceFiles, zh: zh.workspaceFiles },
    iconUrl: new URL('../../icon.svg', import.meta.url).href,
    description: { en: en.browse, zh: zh.browse },
    open: (workspaceId) => open({ workspaceId, path: '.' }),
  });
  fileCompletion(ctx);
  ctx.inject(['miniSlots'], registerToolViews);
}
