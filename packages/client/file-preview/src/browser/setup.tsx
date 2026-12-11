import './style.css';
import { useCallback, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import type { Context } from 'mini-harness/cordis';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type {
  FactoryViewProps,
  SlotProps,
  SlotViewProps,
  PropsLocale,
} from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { RightTabViewProps } from '@mini-harness/ui-layout/browser/api';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import {
  ActionButton,
  Button,
  FileTypeIcon,
  IconButton,
  ModalDialog,
  PanelHeader,
} from '@mini-harness/ui-components';
import { codeExtensions, extension } from '@mini-harness/workspaces/file-type';
import type { PreviewResource, PreviewTarget } from '@mini-harness/file-preview/preview';
import type { MarkdownProps } from '@mini-harness/ui-markdown';
import type {} from '@mini-harness/client-files/browser/api';
import type {} from '@mini-harness/client-workspaces/browser/api';
import type {} from '@mini-harness/files/tree';
import { imageMime, mediaType, type PreviewContent } from '@mini-harness/file-preview/content';
import { blobUrl, bytes, copyFileText, downloadFile, fetchContent, nameOf, readOriginal } from './content.ts';
import { bindMarkdownNavigation, workspaceLinkIcon } from '@mini-harness/workspaces/navigation';
import type { DocumentBodyOwner, DocumentPreviewInput } from './api.ts';
import { Source } from './source.tsx';
import { en, zh } from './locale.ts';

type Actions = {
  download(): Promise<void>;
  copyFile(): Promise<void>;
};
function FileActions({
  signal,
  download,
  copyFile,
  copy,
  report,
  t,
  formatError,
}: Actions &
  PropsLocale<'preview'> & {
    signal: AbortSignal;
    copy?: boolean;
    report(message: unknown): void;
  }) {
  const run = (action: () => Promise<void>) => async () => {
    report(undefined);
    try {
      await action();
    } catch (error) {
      if (!signal.aborted) report(error);
      throw error;
    }
  };
  return (
    <>
      <ActionButton
        label={t('downloadFile')}
        icon="download"
        signal={signal}
        run={run(download)}
        failureLabel={formatError}
      />
      {copy && (
        <ActionButton
          label={t('copyFile')}
          successLabel={t('copied')}
          icon="copy"
          signal={signal}
          run={run(copyFile)}
          failureLabel={formatError}
        />
      )}
    </>
  );
}
function Media({
  data,
  mimeType,
  name,
  signal,
  fail,
}: Extract<PreviewContent, { kind: 'bytes' }> & {
  name: string;
  signal: AbortSignal;
  fail(): void;
}) {
  const image = useRef<HTMLImageElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  useLayoutEffect(() => {
    if (signal.aborted) return;
    const node = image.current ?? video.current!;
    const lifetime = new AbortController();
    node.src = blobUrl(data, mimeType, AbortSignal.any([signal, lifetime.signal]));
    return () => {
      if (node instanceof HTMLVideoElement) node.pause();
      node.removeAttribute('src');
      if (node instanceof HTMLVideoElement) node.load();
      lifetime.abort();
    };
  }, [data, mimeType, signal]);
  if (imageMime.test(mimeType))
    return <img ref={image} className="file-preview-media" alt={name} onError={fail} />;
  return (
    <video ref={video} className="file-preview-media" aria-label={name} controls playsInline onError={fail} />
  );
}
function TextPreview({
  resource,
  signal,
  openRelative,
  t,
  Markdown,
  content,
  showSource,
  report,
}: PropsLocale<'preview'> & {
  resource: PreviewResource;
  signal: AbortSignal;
  openRelative(path: string): void;
  Markdown: ComponentType<MarkdownProps>;
  content: string;
  showSource: boolean;
  report(message: unknown): void;
}) {
  const rendered = useRef<HTMLDivElement>(null);
  const ext = extension(nameOf(resource));
  const markdown = ext === 'md' || ext === 'markdown';
  useLayoutEffect(() => {
    if (!markdown) return;
    const own = new AbortController();
    bindMarkdownNavigation(rendered.current!, AbortSignal.any([signal, own.signal]), {
      open(path) {
        if (resource.kind === 'workspace') openRelative(path);
        else report(t('relativeNeedsWorkspace'));
      },
      labels: { invalidLink: t('invalidLink'), anchorsUnsupported: t('anchorsUnsupported') },
      report,
    });
    return () => own.abort();
  }, [markdown, openRelative, report, resource.kind, signal, t]);
  return (
    <>
      <div hidden={markdown && !showSource}>
        <Source content={content} highlight={codeExtensions.has(ext)} notice={t('lineLimit')} />
      </div>
      {markdown && (
        <div ref={rendered} hidden={showSource}>
          <Markdown
            text={content}
            {...(resource.kind === 'workspace' ? { linkIcon: workspaceLinkIcon } : {})}
          />
        </div>
      )}
    </>
  );
}
function previewTarget(resource: PreviewResource, owner?: string): PreviewTarget {
  if (resource.kind === 'workspace') return { kind: 'tab', owner: resource.workspaceId };
  if (mediaType(resource.name, resource.mimeType)) return { kind: 'media' };
  if (owner) return { kind: 'tab', owner };
  return { kind: 'dialog' };
}
function setup(ctx: Context) {
  ctx.locale.register('preview', { en, zh });
  const slots = ctx.miniSlots;
  const memoryScopes = new WeakMap<AbortSignal, number>();
  let nextMemoryScope = 0;
  function identity(resource: PreviewResource) {
    if (resource.kind === 'workspace')
      return JSON.stringify([resource.kind, resource.workspaceId, resource.path]);
    if (resource.kind === 'attachment')
      return JSON.stringify([resource.kind, resource.sessionId, resource.id]);
    let scope = memoryScopes.get(resource.signal);
    if (scope === undefined) {
      scope = nextMemoryScope++;
      memoryScopes.set(resource.signal, scope);
    }
    return JSON.stringify([resource.kind, scope, resource.key]);
  }
  const sources = createResourceProvider(
    {
      key: identity,
      load: (resource: PreviewResource, signal: AbortSignal) => fetchContent(ctx, resource, signal),
    },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );
  const dependencies = new Map<
    AbortSignal,
    { owner: Observable<DocumentPreviewInput>; resources: readonly PreviewResource[] }
  >();
  ctx.miniProjections.register('files', {
    sync(_revision, reconnect, id) {
      const changed = (resource: PreviewResource) =>
        resource.kind === 'workspace' && (reconnect || !id || id === resource.workspaceId);
      return sources.invalidate(
        (resource) =>
          changed(resource) ||
          [...dependencies.values()].some(
            (entry) =>
              identity(entry.owner.getSnapshot().resource) === identity(resource) &&
              entry.resources.some(changed),
          ),
      );
    },
  });
  window.addEventListener(
    'focus',
    () => {
      void sources.invalidate((resource) => resource.kind === 'workspace');
    },
    { signal: ctx.fiber.signal },
  );
  const filesAvailable = {
    getSnapshot: () => Boolean(ctx.get('miniFileTree')),
    subscribe: (notify: () => void) =>
      ctx.on('internal/service', (name) => {
        if (name === 'miniFileTree') notify();
      }),
  };
  function injectPreview(owner: Observable<DocumentPreviewInput>, signal: AbortSignal) {
    const source = sources.follow(
      { getSnapshot: () => owner.getSnapshot().resource, subscribe: owner.subscribe },
      signal,
    );
    const entry = { owner, resources: Array<PreviewResource>() };
    let current = identity(owner.getSnapshot().resource);
    const activate = () => {
      const next = identity(owner.getSnapshot().resource);
      if (next !== current) {
        entry.resources = [];
        current = next;
      }
      source.setActive(owner.getSnapshot().active);
    };
    activate();
    const release = owner.subscribe(activate);
    dependencies.set(signal, entry);
    signal.addEventListener(
      'abort',
      () => {
        release();
        dependencies.delete(signal);
      },
      { once: true },
    );
    const addResource = (resource: PreviewResource) => {
      if (!signal.aborted && !entry.resources.some((item) => identity(item) === identity(resource)))
        entry.resources = [...entry.resources, resource];
    };
    return {
      hooks: { content: source, filesAvailable, workspaces: ctx.miniWorkspaces },
      Markdown: ctx.miniMarkdown.View,
      reload: source.refresh,
      address: () => identity(owner.getSnapshot().resource),
      isCurrent: (content: PreviewContent) => !signal.aborted && source.getSnapshot().data === content,
      download: () => downloadFile(ctx, owner.getSnapshot().resource, signal),
      copyFile: () => copyFileText(ctx, owner.getSnapshot().resource, signal),
      addResource,
      setResources: (resources: readonly PreviewResource[]) => {
        if (!signal.aborted) entry.resources = [...resources];
      },
      async read(consumer: AbortSignal, resource = owner.getSnapshot().resource) {
        addResource(resource);
        return bytes(await readOriginal(ctx, resource, AbortSignal.any([signal, consumer])));
      },
      browse(path: string) {
        const { resource } = owner.getSnapshot();
        if (!signal.aborted && resource.kind === 'workspace') ctx.get('miniFileTree')?.open(path, resource);
      },
      openRelative(path: string) {
        const { resource } = owner.getSnapshot();
        if (!signal.aborted && resource.kind === 'workspace')
          ctx.miniFilePreview.open({
            ...resource,
            path: path.startsWith('/')
              ? '.' + path
              : resource.path.slice(0, resource.path.lastIndexOf('/') + 1) + path,
          });
      },
      openFile(path: string) {
        const { resource } = owner.getSnapshot();
        if (!signal.aborted && resource.kind === 'workspace') ctx.miniFilePreview.open({ ...resource, path });
      },
    };
  }
  slots.registerFactory(
    'sidebar.document.preview',
    slots.bind(
      (owner: Observable<FactoryViewProps<'sidebar.document.preview'>>, signal) => {
        const preview = injectPreview(owner, signal);
        return {
          ...preview,
          hooks: { ...preview.hooks, native: slots.outlet('sidebar.right.tab.document.office.native') },
          Navigator: slots.factory('sidebar.files.navigator'),
          Toggle: slots.factory('sidebar.files.navigator.toggle'),
        };
      },
      function DocumentPreview(props) {
        const {
          resource,
          active,
          signal,
          pane = 'right',
          useContent,
          useFilesAvailable,
          useWorkspaces,
          useNative,
          Navigator,
          Toggle,
          reload,
          browse,
          openFile,
          read,
          addResource,
          setResources,
          address,
          isCurrent,
          t,
          formatError,
        } = props;
        const { data, pending, error } = useContent((value) => value);
        const files = useFilesAvailable((value) => value);
        const workspace = useWorkspaces((values) =>
          resource.kind === 'workspace' ? values.find((item) => item.id === resource.workspaceId) : undefined,
        );
        const nativeAvailable = useNative((entries) => entries.length > 0);
        const [showSource, setShowSource] = useState(false);
        const [wrap, setWrap] = useState(false);
        const [actionError, setActionError] = useState<unknown>();
        const [reported, setReported] = useState<{ data: PreviewContent | undefined; message: unknown }>();
        const report = useCallback((message: unknown) => setReported({ data, message }), [data]);
        const [unavailable, setUnavailable] = useState<PreviewContent>();
        const nativeUnavailable = useCallback(() => {
          if (data && isCurrent(data)) setUnavailable(data);
        }, [data, isCurrent]);
        const shared = useRef<HTMLDivElement>(null);
        const scroll = useRef<{ node: HTMLElement | null; top: number }>({ node: null, top: 0 });
        const retainScroll = useCallback(() => {
          scroll.current.top = scroll.current.node?.scrollTop ?? 0;
        }, []);
        const scrollportRef = useCallback(
          (node: HTMLElement | null) => {
            scroll.current.node?.removeEventListener('scroll', retainScroll);
            scroll.current.node = node ?? shared.current;
            if (scroll.current.node) {
              scroll.current.node.scrollTop = scroll.current.top;
              scroll.current.node.addEventListener('scroll', retainScroll);
            }
          },
          [retainScroll],
        );
        useLayoutEffect(() => {
          if (!scroll.current.node) scrollportRef(shared.current);
          return () => scroll.current.node?.removeEventListener('scroll', retainScroll);
        }, [scrollportRef]);
        const name = nameOf(resource);
        const path = resource.kind === 'workspace' ? resource.path : name;
        const ext = extension(name);
        const markdown = ext === 'md' || ext === 'markdown';
        const office = /^(?:docx?|xlsx?|pptx?|odt|ods|odp|rtf|pdf)$/.test(ext);
        const native = /^(?:docx|xlsx|pptx)$/.test(ext) && nativeAvailable && unavailable !== data;
        let pathOwner;
        if (resource.kind === 'workspace' && workspace) {
          pathOwner = {
            resource,
            workspaceId: resource.workspaceId,
            absolutePath: workspace.path.replace(/[\\/]$/, '') + '/' + resource.path,
          };
        }
        let status = '';
        if (pending) status = t('loadingFile');
        else if (error !== undefined) status = formatError(error);
        else if (reported?.data === data) status = formatError(reported?.message);
        else if (data?.kind === 'text' && data.truncated) status = t('byteLimit');
        else if (data?.kind === 'directory' && !files) status = t('browseUnavailable');
        const unavailableView = (
          <>
            <p className="hint" role="status">
              {t('previewUnavailable')}
            </p>
            {pathOwner && <Slot name="sidebar.right.tab.document.unpreviewable" owner={pathOwner} />}
          </>
        );
        let body: DocumentBodyOwner | undefined;
        if (data)
          body = {
            resource,
            resourceAddress: address(),
            content: data,
            active,
            wrap,
            scrollportRef,
            read: (consumer, dependency = resource) => read(consumer, dependency),
            reload,
            addResource,
            setResources,
          };
        let fallback = unavailableView;
        if (body && office) {
          let converted = (
            <Slot
              name="sidebar.right.tab.document.office.pdf"
              entryKey="office"
              owner={body}
              fallback={unavailableView}
            />
          );
          if (/^(?:xls|xlsx|ods)$/.test(ext))
            converted = (
              <Slot
                name="sidebar.right.tab.document.office.spreadsheet"
                entryKey="office"
                owner={body}
                fallback={unavailableView}
              />
            );
          fallback = converted;
          if (native)
            fallback = (
              <Slot
                name="sidebar.right.tab.document.office.native"
                owner={{ ...body, onNativeUnavailable: nativeUnavailable }}
                fallback={converted}
              />
            );
        } else if (data?.kind === 'text') {
          fallback = <TextPreview {...props} content={data.text} showSource={showSource} report={report} />;
        } else if (data?.kind === 'bytes') {
          fallback = <Media {...data} name={name} signal={signal} fail={() => report(t('mediaFailed'))} />;
        } else if (data?.kind === 'directory') {
          fallback = (
            <>
              {files && (
                <Button variant="quiet" onClick={() => browse(path)}>
                  {t('browseDirectory')}
                </Button>
              )}
            </>
          );
        }
        return (
          <section className="document-preview">
            <PanelHeader
              title={
                <span className="document-title ui-truncate" title={path}>
                  <FileTypeIcon path={path} />
                  {path}
                </span>
              }
              actions={
                <>
                  {body && (
                    <Slot
                      name="sidebar.right.tab.document.action"
                      entryKey={ext || data?.kind || ''}
                      owner={body}
                      fallback={
                        native ? (
                          <Slot name="sidebar.right.tab.document.office.native.action" owner={body} />
                        ) : null
                      }
                    />
                  )}
                  {data?.kind === 'text' && markdown && (
                    <IconButton
                      label={t(showSource ? 'viewRendered' : 'viewSource')}
                      name={showSource ? 'eye' : 'code'}
                      onClick={() => setShowSource(!showSource)}
                    />
                  )}
                  {data?.kind === 'text' && (!markdown || showSource) && (
                    <Button variant="quiet" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
                      {t('wrapLines')}
                    </Button>
                  )}
                  {resource.kind === 'workspace' && (
                    <IconButton label={t('refreshFile')} name="refresh" onClick={reload} />
                  )}
                  {data && data.kind !== 'directory' && (
                    <FileActions {...props} copy={data.kind === 'text'} report={setActionError} />
                  )}
                  {pathOwner && <Slot name="sidebar.right.tab.document.actions" owner={pathOwner} />}
                  {resource.kind === 'workspace' && files && (
                    <Toggle workspaceId={resource.workspaceId} pane={pane} />
                  )}
                </>
              }
            />
            <p className="form-error" role="status">
              {actionError === undefined ? null : formatError(actionError)}
            </p>
            <p className="hint" role="status">
              {status}
            </p>
            <div className="document-layout">
              {resource.kind === 'workspace' && files && (
                <Navigator
                  workspaceId={resource.workspaceId}
                  pane={pane}
                  path="."
                  current={resource.path}
                  active={active}
                  onOpen={openFile}
                />
              )}
              <div ref={shared} className="document-body" data-wrap={wrap || undefined}>
                {body && (
                  <Slot
                    name="sidebar.right.tab.document"
                    entryKey={ext || body.content.kind}
                    owner={body}
                    fallback={fallback}
                  />
                )}
              </div>
            </div>
          </section>
        );
      },
      'preview',
    ),
    {
      scope: 'session-maybe',
      slots: {},
      children: {
        'sidebar.right.tab.document': { kind: 'keyed', scope: 'session-maybe' },
        'sidebar.right.tab.document.action': { kind: 'keyed', scope: 'session-maybe' },
        'sidebar.right.tab.document.actions': { kind: 'list', scope: 'session-maybe' },
        'sidebar.right.tab.document.unpreviewable': { kind: 'list', scope: 'session-maybe' },
        'sidebar.right.tab.document.office.native': { kind: 'single', scope: 'session-maybe' },
        'sidebar.right.tab.document.office.native.action': { kind: 'single', scope: 'session-maybe' },
        'sidebar.right.tab.document.office.spreadsheet': { kind: 'keyed', scope: 'session-maybe' },
        'sidebar.right.tab.document.office.pdf': { kind: 'keyed', scope: 'session-maybe' },
      },
    },
  );
  const Preview = slots.factory('sidebar.document.preview');
  const MediaDialog = slots.bind(
    (owner: Observable<DocumentPreviewInput & { close(): void } & SlotViewProps<'root'>>, signal) =>
      injectPreview(owner, signal),
    function MediaDialog(props) {
      const { resource, signal, close, useContent, t, formatError } = props;
      const [actual, setActual] = useState(false);
      const [mediaError, setMediaError] = useState(false);
      const [actionError, setActionError] = useState<unknown>();
      const { data, error, pending } = useContent((value) => value);
      let status = '';
      if (pending) status = t('loadingPreview');
      else if (error !== undefined) status = formatError(error);
      else if (data?.kind !== 'bytes') status = t('noMedia');
      else if (mediaError) status = t('mediaFailed');
      return (
        <ModalDialog
          title={nameOf(resource)}
          closeLabel={t('closePreview')}
          close={close}
          className="file-media-dialog"
          bodyClassName={'file-media-viewport' + (actual ? ' actual-size' : '')}
        >
          <p className="form-error" role="status">
            {actionError === undefined ? null : formatError(actionError)}
          </p>
          <div className="file-media-content">
            {status && <p role="status">{status}</p>}
            {!status && data?.kind === 'bytes' && (
              <Media {...data} name={nameOf(resource)} signal={signal} fail={() => setMediaError(true)} />
            )}
          </div>
          <div className="file-media-controls">
            {!status && data?.kind === 'bytes' && imageMime.test(data.mimeType) && (
              <Button variant="quiet" aria-pressed={actual} onClick={() => setActual(!actual)}>
                {t(actual ? 'fitWindow' : 'actualSize')}
              </Button>
            )}
            <FileActions {...props} report={setActionError} />
          </div>
        </ModalDialog>
      );
    },
    'preview',
  );
  const tab = ctx.miniTabs.register<PreviewResource>('file-preview.resource', {
    persistence: {
      save(resource) {
        if (resource.kind === 'workspace') return { kind: resource.kind, path: resource.path };
        if (resource.kind === 'attachment') {
          const { kind, sessionId, id, name, mimeType } = resource;
          return { kind, sessionId, id, name, mimeType };
        }
      },
      restore(resource, workspaceId) {
        if (!resource || typeof resource !== 'object' || Array.isArray(resource)) return;
        if (resource.kind === 'workspace' && isCanonicalWorkspacePath(resource.path))
          return { kind: 'workspace', workspaceId, path: resource.path };
        const { kind, sessionId, id, name, mimeType } = resource;
        if (
          kind === 'attachment' &&
          typeof sessionId === 'string' &&
          typeof id === 'string' &&
          typeof name === 'string' &&
          typeof mimeType === 'string'
        )
          return { kind, sessionId, id, name, mimeType };
      },
    },
    title: nameOf,
  });
  const TabView = ({ data, workspaceId, active }: RightTabViewProps<PreviewResource>) => (
    <Preview resource={data} workspaceId={workspaceId} active={active} />
  );
  const TabTitle = ({ data }: RightTabViewProps<PreviewResource>) => (
    <>
      <FileTypeIcon path={nameOf(data)} />
      {nameOf(data)}
    </>
  );
  // Preview's persistence codec owns the discriminated payload at the generic tab registration boundary.
  slots.register('sidebar.right.pane.tab', TabView as ComponentType<SlotProps<'sidebar.right.pane.tab'>>, {
    key: 'file-preview.resource',
  });
  slots.register(
    'sidebar.right.pane.tab.title',
    TabTitle as ComponentType<SlotProps<'sidebar.right.pane.tab.title'>>,
    { key: 'file-preview.resource' },
  );
  const lifetime = ctx.fiber.signal;
  const { subscribe, notify } = createNotifier(lifetime, (error) => ctx.logger.error(error));
  let nextId = 0;
  let modal:
    | { id: number; resource: PreviewResource; kind: 'media' | 'dialog'; signal: AbortSignal; close(): void }
    | undefined;
  ctx.on('layout/tab-scope-changed', () => modal?.close());
  slots.register(
    'shell.overlay',
    slots.bind(
      (_owner: Observable<SlotProps<'shell.overlay'>>) => ({
        hooks: { modal: { getSnapshot: () => modal, subscribe } },
      }),
      ({ useModal, t }) => {
        const current = useModal((value) => value);
        if (!current) return null;
        if (current.kind === 'media')
          return <MediaDialog key={current.id} {...current} scope={{ kind: 'root' }} active />;
        return (
          <ModalDialog
            key={current.id}
            title={nameOf(current.resource)}
            closeLabel={t('closePreview')}
            close={current.close}
            className="file-preview-dialog"
          >
            <Preview resource={current.resource} signal={current.signal} active />
          </ModalDialog>
        );
      },
      'preview',
    ),
    { id: 'file-preview' },
  );
  function open(resource: PreviewResource, owner?: string) {
    if (lifetime.aborted) return;
    if (resource.kind === 'workspace') {
      if (resource.path.endsWith('/')) {
        const files = ctx.get('miniFileTree');
        if (files) {
          files.open(resource.path, { workspaceId: resource.workspaceId });
          return;
        }
      }
      resource = { ...resource, path: normalizeWorkspacePath(resource.path) };
    }
    const target = previewTarget(resource, owner);
    const signal = resource.kind === 'memory' ? AbortSignal.any([lifetime, resource.signal]) : lifetime;
    if (signal.aborted) return;
    if (target.kind === 'tab') {
      tab.open({
        owner: target.owner,
        key: identity(resource),
        data: resource,
        ...(resource.kind === 'memory' ? { signal } : {}),
      });
      return;
    }
    modal?.close();
    const controller = new AbortController();
    const own = AbortSignal.any([controller.signal, signal]);
    const request = {
      id: nextId++,
      resource,
      kind: target.kind,
      signal: own,
      close: () => controller.abort(),
    };
    modal = request;
    own.addEventListener(
      'abort',
      () => {
        if (modal === request) {
          modal = undefined;
          notify();
        }
      },
      { once: true },
    );
    notify();
  }
  ctx.provide('miniFilePreview', { target: previewTarget, open });
}
export default {
  inject: [
    'miniTabs',
    'miniProjections',
    'miniSlots',
    'miniSessions',
    'miniMarkdown',
    'miniWorkspaces',
    'locale',
  ],
  provide: ['miniFilePreview'],
  apply: setup,
};
