import './style.css';
import type { DirectoryScope } from '@mini-harness/files/tree';
import type {} from '@mini-harness/client-workspaces/browser/api';
import type {} from '@mini-harness/file-preview/preview';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import type { Context } from 'mini-harness/cordis';
import { fileCompletion } from './completion.ts';
import type { RightTabViewProps } from '@mini-harness/ui-layout/browser/api';
import { createExpansion, readDirectory, type Directory, type DirectoryResource } from './data.ts';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { en, zh } from './locale.ts';
import { bindDirectoryRows, FileTree } from './tree.tsx';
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
  const expansions = new WeakMap<AbortSignal, ReturnType<typeof createExpansion>>();
  const Rows = bindDirectoryRows(ctx, directories);
  const preview = {
    getSnapshot: () => Boolean(ctx.get('miniFilePreview')),
    subscribe: (listener: () => void) =>
      ctx.on('internal/service', (name) => {
        if (name === 'miniFilePreview') listener();
      }),
  };
  const tab = ctx.miniTabs.register<Directory>('files.directory', {
    persistence: {
      save: ({ path }) => path,
      restore: (data) => (isCanonicalWorkspacePath(data) ? { path: data, expanded: new Set() } : undefined),
    },
    title: ({ path }) => (path === '.' ? { en: 'Files', zh: '文件' } : (path.split('/').at(-1) ?? path)),
    View: ctx.miniSlots.bind(
      (owner: RightTabViewProps<Directory>, viewSignal) => {
        let expanded = expansions.get(viewSignal);
        if (!expanded) {
          expanded = createExpansion(ctx, owner.data, viewSignal);
          expansions.set(viewSignal, expanded);
        }
        return {
          hooks: { expanded, workspaces: ctx.miniWorkspaces, preview },
          Rows,
          refresh: () =>
            directories.invalidate(
              ({ workspaceId, path }) =>
                workspaceId === owner.scope &&
                (owner.data.path === '.' ||
                  path === owner.data.path ||
                  path.startsWith(owner.data.path + '/')),
            ),
          toggle: expanded.toggle,
          open: (path: string) => open(path, { workspaceId: owner.scope }),
          preview: (path: string) => {
            if (!owner.signal.aborted)
              ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId: owner.scope, path });
          },
        };
      },
      function DirectoryView({
        data: { path },
        scope,
        active,
        signal,
        useExpanded,
        useWorkspaces,
        usePreview,
        Rows,
        refresh,
        toggle,
        open,
        preview,
        t,
      }) {
        const name =
          useWorkspaces((values) => values.find((item) => item.id === scope)?.name) ?? t('workspace');
        return (
          <FileTree path={path} name={name} refresh={refresh} open={open} t={t}>
            <Rows
              path={path}
              workspaceId={scope}
              active={active}
              signal={signal}
              expanded={useExpanded((value) => value)}
              canPreview={usePreview((value) => value)}
              toggle={toggle}
              preview={preview}
            />
          </FileTree>
        );
      },
      'files',
    ),
  });
  function open(path: string, { workspaceId }: DirectoryScope) {
    path = normalizeWorkspacePath(path);
    tab.open({ owner: workspaceId, key: path, data: { path, expanded: new Set() } });
  }
  ctx.provide('miniFileTree', { open });
  ctx.miniTabs.contribute('files', {
    title: { en: en.workspaceFiles, zh: zh.workspaceFiles },
    icon: 'files',
    description: { en: en.browse, zh: zh.browse },
    open: (workspaceId) => open('.', { workspaceId }),
  });
  fileCompletion(ctx);
  ctx.inject(['miniToolPresentation', 'miniSlots'], registerMutationRecords);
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
