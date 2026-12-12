import type { DirectoryScope } from '@mini-harness/files/tree';
import type {} from '@mini-harness/ui-layout/browser/api';
import type {} from '@mini-harness/client-workspaces/browser/api';
import type {} from '@mini-harness/file-preview/preview';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import type { Context } from '@catyugu/mini-harness/cordis';
import { fileCompletion } from './completion.ts';
import {
  createDirectory,
  readDirectory,
  type Directory,
  type DirectoryResource,
  type DirectorySnapshot,
} from './data.ts';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { en, zh } from './locale.ts';
import { registerDirectoryRows, FileTree } from './tree.tsx';
import { registerMutationRecords } from './mutation-records.tsx';

function setup(ctx: Context) {
  ctx.locale.register('files', { en, zh });
  const directories = createResourceProvider(
    {
      key: ({ workspaceId, path }: DirectoryResource) => JSON.stringify([workspaceId, path]),
      load: ({ workspaceId, path }: DirectoryResource, signal: AbortSignal) =>
        readDirectory(ctx, { workspaceId }, path, signal),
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
  const preview = {
    getSnapshot: () => Boolean(ctx.get('miniFilePreview')),
    subscribe: (listener: () => void) =>
      ctx.on('internal/service', (name) => {
        if (name === 'miniFilePreview') listener();
      }),
  };
  const absentSnapshot: DirectorySnapshot = { expanded: new Set(), listings: new Map() };
  const absentDirectory = { getSnapshot: () => absentSnapshot, subscribe: () => () => {} };
  const tab = ctx.miniTabs.register<Directory>('files.directory', {
    persistence: {
      save: ({ path }) => path,
      restore: (data, scope) =>
        isCanonicalWorkspacePath(data) ? createDirectory(ctx, scope, data, directories) : undefined,
    },
    title: ({ path }) => (path === '.' ? { en: 'Files', zh: '文件' } : (path.split('/').at(-1) ?? path)),
  });
  ctx.miniSlots.inject('panel.tab', () =>
    ctx.miniSlots.register(
      {
        name: 'panel.tab',
        key: 'files.directory',
        inject: () => ({
          hooks: { workspaces: ctx.miniWorkspaces, preview },
          keyedHooks: { directory: (directory: Directory | undefined) => directory ?? absentDirectory },
          refresh: (scope: string, directory: Directory) =>
            directories.invalidate(
              ({ workspaceId, path }) =>
                workspaceId === scope &&
                (directory.path === '.' || path === directory.path || path.startsWith(directory.path + '/')),
            ),
          toggle: (directory: Directory, path: string, open: boolean) => directory.toggle(path, open),
          open: (path: string, scope: string) => open(path, { workspaceId: scope }),
          preview: (path: string, scope: string, signal: AbortSignal) => {
            if (!signal.aborted)
              ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId: scope, path });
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
            open={(path) => open(path, scope)}
            t={t}
          >
            {renderFactorySlot('files.tree', {
              path,
              ...snapshot,
              canPreview: usePreview((value) => value),
              toggle: (path, open) => {
                if (!signal.aborted) toggle(directory, path, open);
              },
              preview: (path) => preview(path, scope, signal),
            })}
          </FileTree>
        );
      },
    ),
  );

  function open(path: string, { workspaceId }: DirectoryScope) {
    path = normalizeWorkspacePath(path);
    tab.open({ owner: workspaceId, key: path, data: createDirectory(ctx, workspaceId, path, directories) });
  }
  ctx.provide('miniFileTree', { open });
  ctx.miniTabs.contribute('files', {
    title: { en: en.workspaceFiles, zh: zh.workspaceFiles },
    icon: 'files',
    description: { en: en.browse, zh: zh.browse },
    open: (workspaceId) => open('.', { workspaceId }),
  });
  fileCompletion(ctx);
  ctx.inject(['miniSlots'], registerMutationRecords);
}

export default {
  inject: [
    'miniSelection',
    'miniWorkspaces',
    'miniProjections',
    'miniTabs',
    'miniComposer',
    'miniSlots',
    'locale',
  ],
  provide: ['miniFileTree'],
  apply: setup,
};
