import './style.css';
import { useLayoutEffect, useRef, type ComponentType, type CSSProperties } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { DirectoryScope } from '@mini-harness/files/tree';
import type {} from '@mini-harness/client-workspaces/browser/api';
import type {} from '@mini-harness/file-preview/preview';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import type { RightTabViewProps } from '@mini-harness/ui-layout/browser/api';
import type { FactoryViewProps, SlotProps } from '@mini-harness/ui-slots/browser/api';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { wait } from '@mini-harness/ui-runtime/http';
import { fileEndpoints } from '@mini-harness/files/endpoints';
import { Button, FileTypeIcon, Icon, IconButton, PanelHeader } from '@mini-harness/ui-components';
import { fileCompletion } from './completion.ts';
import { directoryView, panes, readDirectory, type DirectoryResource } from './data.ts';
import type { TreeEntry } from './api.ts';
import { en, zh } from './locale.ts';
import { registerTree } from './tree.tsx';
import { registerMutationRecords } from './mutation-records.tsx';

interface Directory {
  path: string;
  sessionId?: string;
}

function setup(ctx: Context) {
  ctx.locale.register('files', { en, zh });
  const slots = ctx.miniSlots;
  const directories = createResourceProvider(
    {
      key: (resource: DirectoryResource) => JSON.stringify(resource),
      async load(resource: DirectoryResource, signal: AbortSignal): Promise<TreeEntry[]> {
        if (resource.query !== undefined) {
          await wait(120, signal);
          const paths = await remoteCall(
            ctx,
            fileEndpoints.search,
            {
              id: resource.workspaceId,
              ...(resource.sessionId === undefined ? {} : { sessionId: resource.sessionId }),
              q: resource.query,
            },
            signal,
          );
          return paths.map((path) => ({
            path,
            name: path.slice(path.lastIndexOf('/') + 1),
            meta: { kind: 'file' },
          }));
        }
        return (await readDirectory(ctx, resource, resource.path, signal)).map(
          ({ name, path, directory }) => ({
            name,
            path,
            meta: { kind: directory ? 'directory' : 'file' },
          }),
        );
      },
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
  const pane = panes(ctx);
  const preview = {
    getSnapshot: () => Boolean(ctx.get('miniFilePreview')),
    subscribe: (listener: () => void) =>
      ctx.on('internal/service', (name) => {
        if (name === 'miniFilePreview') listener();
      }),
  };
  registerTree(ctx);
  const Tree = slots.factory('sidebar.files.tree');
  slots.registerFactory(
    'sidebar.files.navigator.toggle',
    slots.bind(
      (owner: Observable<FactoryViewProps<'sidebar.files.navigator.toggle'>>, signal) => {
        const state = pane(owner, signal);
        return {
          hooks: { navigator: state },
          toggleRef: state.toggleRef,
          toggle: () => state.change({ open: !state.getSnapshot().open }),
        };
      },
      ({ useNavigator, toggleRef, toggle, t }) => {
        const open = useNavigator((state) => state.open);
        return (
          <IconButton
            ref={toggleRef}
            name={open ? 'folder-open' : 'folder'}
            label={t(open ? 'hideNavigator' : 'showNavigator')}
            aria-expanded={open}
            onClick={toggle}
          />
        );
      },
      'files',
    ),
    { scope: 'session-maybe', slots: {} },
  );
  slots.registerFactory(
    'sidebar.files.navigator',
    slots.bind(
      (owner: Observable<FactoryViewProps<'sidebar.files.navigator'>>, signal) => {
        const state = pane(owner, signal);
        let revealed = '';
        const reveal = () => {
          const { workspaceId, scope, current, active, page } = owner.getSnapshot();
          if (!active || (!page && !state.getSnapshot().open)) {
            revealed = '';
            return;
          }
          if (!current) return;
          const key = JSON.stringify([workspaceId, scope, current]);
          if (key === revealed) return;
          revealed = key;
          const expanded = new Set(state.getSnapshot().expanded);
          for (let slash = current.lastIndexOf('/'); slash >= 0; slash = current.lastIndexOf('/', slash - 1))
            expanded.add(current.slice(0, slash));
          state.change({ expanded: [...expanded] });
        };
        reveal();
        const releases = [owner.subscribe(reveal), state.subscribe(reveal)];
        signal.addEventListener(
          'abort',
          () => {
            for (const release of releases) release();
          },
          { once: true },
        );
        const data = directoryView(ctx, owner, state, directories, signal);
        return {
          Tree,
          hooks: { navigator: state, entries: data, workspaces: ctx.miniWorkspaces },
          search: (query: string) => state.change({ query }),
          hide() {
            state.change({ open: false });
            state.focusToggle();
          },
          resize: (width: number) => state.change({ width: Math.max(160, Math.min(480, width)) }),
          toggle(entry: TreeEntry, expanded: boolean) {
            const next = new Set(state.getSnapshot().expanded);
            if (expanded) next.add(entry.path);
            else next.delete(entry.path);
            state.change({ expanded: [...next] });
          },
          openDirectory(path: string) {
            const { workspaceId, scope } = owner.getSnapshot();
            open(path, { workspaceId, ...(scope.kind === 'session' ? { sessionId: scope.sessionId } : {}) });
          },
          refresh: () =>
            directories.invalidate((value) => value.workspaceId === owner.getSnapshot().workspaceId),
        };
      },
      function Navigator({
        workspaceId,
        path,
        active,
        page,
        current,
        onOpen,
        canOpen = true,
        Tree,
        useNavigator,
        useEntries,
        useWorkspaces,
        toggle,
        search,
        hide,
        resize,
        openDirectory,
        refresh,
        t,
      }) {
        const state = useNavigator((value) => value);
        const data = useEntries((value) => value);
        const workspace = useWorkspaces((values) => values.find((entry) => entry.id === workspaceId));
        const searchInput = useRef<HTMLInputElement>(null);
        const drag = useRef<{ x: number; width: number }>(undefined);
        useLayoutEffect(() => {
          if (state.open && active && !page) searchInput.current?.focus();
        }, [state.open, active, page]);
        if (!page && !state.open) return null;
        const parts = path === '.' ? [] : path.split('/');
        const absolutePath = workspace?.path.replace(/[\\/]$/, '') + (path === '.' ? '' : '/' + path);
        return (
          <aside
            className="file-navigator"
            data-files-navigator
            style={{ '--navigator-width': state.width + 'px' } as CSSProperties}
            aria-label={t('workspaceFiles')}
            hidden={!active}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !page) {
                event.preventDefault();
                hide();
              }
            }}
          >
            <PanelHeader
              title={
                <nav className="file-breadcrumbs" aria-label={t('filePath')}>
                  <Button variant="quiet" onClick={() => openDirectory('.')}>
                    {workspace?.name ?? t('workspace')}
                  </Button>
                  {parts.map((part, index) => (
                    <Button
                      key={index}
                      variant="quiet"
                      onClick={() => openDirectory(parts.slice(0, index + 1).join('/'))}
                    >
                      <Icon name="chevron" />
                      {part}
                    </Button>
                  ))}
                </nav>
              }
              actions={
                <>
                  {workspace && (
                    <Slot name="sidebar.right.tab.files.actions" owner={{ workspaceId, absolutePath }} />
                  )}
                  <IconButton label={t('refreshFiles')} name="refresh" onClick={refresh} />
                </>
              }
            />
            <input
              ref={searchInput}
              type="search"
              aria-label={t('searchFiles')}
              placeholder={t('searchFiles')}
              value={state.query}
              onChange={(event) => search(event.target.value)}
            />
            <Tree
              root={path}
              {...data}
              highlight={state.query}
              {...(current === undefined ? {} : { current })}
              onToggle={toggle}
              onOpen={(entry) => onOpen(entry.path)}
              canOpen={() => canOpen}
            />
            {state.query &&
              !data.entries.length &&
              !data.directories?.[path]?.loading &&
              !data.directories?.[path]?.failure && <p className="hint">{t('noMatching')}</p>}
            {!page && (
              <div
                data-files-navigator-resize
                className="file-navigator-resize"
                role="separator"
                aria-orientation="vertical"
                aria-label={t('resizeNavigator')}
                tabIndex={0}
                aria-valuemin={160}
                aria-valuemax={480}
                aria-valuenow={state.width}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault();
                    resize(state.width + (event.key === 'ArrowRight' ? 20 : -20));
                  }
                }}
                onPointerDown={(event) => {
                  drag.current = { x: event.clientX, width: state.width };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
                  if (drag.current) resize(drag.current.width + event.clientX - drag.current.x);
                }}
                onPointerUp={(event) => event.currentTarget.releasePointerCapture(event.pointerId)}
                onLostPointerCapture={() => {
                  drag.current = undefined;
                }}
              />
            )}
          </aside>
        );
      },
      'files',
    ),
    {
      scope: 'session-maybe',
      slots: {},
      children: { 'sidebar.right.tab.files.actions': { kind: 'list', scope: 'session-maybe' } },
    },
  );
  const Navigator = slots.factory('sidebar.files.navigator');
  const tab = ctx.miniTabs.register<Directory>('files.directory', {
    persistence: {
      save: ({ path, sessionId }) => ({ path, ...(sessionId === undefined ? {} : { sessionId }) }),
      restore(data) {
        if (!data || typeof data !== 'object' || Array.isArray(data) || !isCanonicalWorkspacePath(data.path))
          return;
        if (data.sessionId === undefined) return { path: data.path };
        if (typeof data.sessionId === 'string' && data.sessionId)
          return { path: data.path, sessionId: data.sessionId };
      },
    },
    title: ({ path }) => (path === '.' ? { en: 'Files', zh: '文件' } : path.slice(path.lastIndexOf('/') + 1)),
  });
  const Directory = slots.bind(
    (owner: Observable<RightTabViewProps<Directory>>, signal) => ({
      Navigator,
      hooks: { available: preview },
      preview(path: string) {
        if (!signal.aborted)
          ctx
            .get('miniFilePreview')
            ?.open({ kind: 'workspace', workspaceId: owner.getSnapshot().workspaceId, path });
      },
    }),
    ({ data: { path, sessionId }, scope, workspaceId, active, Navigator, useAvailable, preview }) => (
      <Navigator
        pane="right"
        scope={sessionId === undefined ? scope : { kind: 'session', sessionId }}
        workspaceId={workspaceId}
        path={path}
        active={active}
        canOpen={useAvailable((value) => value)}
        page
        onOpen={preview}
      />
    ),
    'files',
  );
  // The directory codec owns path and optional session origin; layout intentionally erases tab types.
  slots.register('sidebar.right.pane.tab', Directory as ComponentType<SlotProps<'sidebar.right.pane.tab'>>, {
    key: 'files.directory',
  });
  const Title = slots.bind(
    (_owner: Observable<RightTabViewProps<Directory>>) => ({}),
    ({ data: { path }, text }) => (
      <>
        <FileTypeIcon path={path} kind="directory" />
        {path === '.' ? text({ en: 'Files', zh: '文件' }) : path.slice(path.lastIndexOf('/') + 1)}
      </>
    ),
    'files',
  );
  slots.register(
    'sidebar.right.pane.tab.title',
    Title as ComponentType<SlotProps<'sidebar.right.pane.tab.title'>>,
    { key: 'files.directory' },
  );
  function open(path: string, { workspaceId, sessionId }: DirectoryScope) {
    if (sessionId === '') throw new Error('A session scope requires a session identity');
    path = normalizeWorkspacePath(path);
    tab.open({
      owner: workspaceId,
      key: JSON.stringify([path, sessionId ?? null]),
      data: { path, ...(sessionId === undefined ? {} : { sessionId }) },
    });
  }
  ctx.provide('miniFileTree', { open });
  slots.register(
    'sidebar.right.tab.guide.entry',
    slots.bind(
      (_owner: Observable<SlotProps<'sidebar.right.tab.guide.entry'>>) => ({}),
      ({ open, t }) => (
        <Button variant="quiet" onClick={open}>
          <Icon name="files" />
          {t('workspaceFiles')}
          <small>{t('browse')}</small>
        </Button>
      ),
      'files',
    ),
    {
      key: 'files',
      metadata: {
        title: { en: en.workspaceFiles, zh: zh.workspaceFiles },
        description: { en: en.browse, zh: zh.browse },
        open: (workspaceId) => open('.', { workspaceId }),
      },
    },
  );
  fileCompletion(ctx);
  registerMutationRecords(ctx);
}
export default {
  inject: ['miniWorkspaces', 'miniProjections', 'miniTabs', 'miniComposer', 'miniSlots', 'locale'],
  provide: ['miniFileTree'],
  apply: setup,
};
