import './style.css';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import type { Context } from 'mini-harness/cordis';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type {
  FactoryViewProps,
  SlotProps,
  SlotViewProps,
  PropsLocale,
  SlotView,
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
  Select,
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
import type {
  DocumentBodyOwner,
  DocumentPathOwner,
  DocumentPreviewInput,
  DocumentRenderer,
  DocumentRevision,
  OfficePdfContent,
} from './api.ts';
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
function Unavailable({
  pathOwner,
  t,
}: Pick<PropsLocale<'preview'>, 't'> & { pathOwner: DocumentPathOwner | undefined }) {
  return (
    <>
      <p className="hint" role="status">
        {t('previewUnavailable')}
      </p>
      {pathOwner && <Slot name="sidebar.right.tab.document.unpreviewable" owner={pathOwner} />}
    </>
  );
}
function setup(ctx: Context) {
  ctx.locale.register('preview', { en, zh });
  const slots = ctx.miniSlots;
  const memoryScopes = new WeakMap<AbortSignal, number>();
  let nextMemoryScope = 0;
  const memoryRevisions = new WeakMap<PreviewResource, number>();
  let nextRevision = 0;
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
  function sourceIdentity(resource: PreviewResource) {
    if (resource.kind !== 'memory') return identity(resource);
    if (!memoryRevisions.has(resource)) memoryRevisions.set(resource, ++nextRevision);
    return identity(resource) + ':' + memoryRevisions.get(resource);
  }
  const sources = createResourceProvider(
    {
      key: sourceIdentity,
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
  const renderers = slots.outlet('sidebar.right.tab.document');
  function injectPreview(owner: Observable<DocumentPreviewInput>, signal: AbortSignal) {
    const source = sources.follow(
      { getSnapshot: () => owner.getSnapshot().resource, subscribe: owner.subscribe },
      signal,
    );
    const entry = { owner, resources: Array<PreviewResource>() };
    const notifications = createNotifier(signal, (error) => ctx.logger.error(error));
    let current = sourceIdentity(owner.getSnapshot().resource);
    let content = source.getSnapshot().data;
    let pending = source.getSnapshot().pending;
    let navigation = owner.getSnapshot().tab?.navigation.revision;
    let record = owner.getSnapshot().tab?.recordSignal;
    let generation = new AbortController();
    const revision = (): DocumentRevision => ({
      id: ++nextRevision,
      signal: AbortSignal.any([signal, generation.signal, ...(record ? [record] : [])]),
    });
    type Renderer = SlotView<SlotProps<'sidebar.right.tab.document'>, DocumentRenderer>;
    let preferred: string | null | undefined;
    let document: {
      revision: DocumentRevision;
      renderer: Renderer | undefined;
      candidates: readonly Renderer[];
    } = { revision: revision(), renderer: undefined, candidates: [] };
    let commandsRecord: AbortSignal | undefined;
    let releaseCommands: (() => void) | undefined;
    const sync = () => {
      const input = owner.getSnapshot();
      const next = sourceIdentity(input.resource);
      const snapshot = source.getSnapshot();
      const filename = nameOf(input.resource).toLowerCase();
      const candidates = renderers
        .getSnapshot()
        .map((renderer) => ({
          renderer,
          length: Math.max(
            0,
            ...renderer.metadata.extensions.map((extension) => {
              const suffix = extension.toLowerCase().replace(/^\./, '');
              return suffix && filename.endsWith('.' + suffix) ? suffix.length : 0;
            }),
          ),
        }))
        .filter(({ length }) => length > 0)
        .sort((a, b) => b.renderer.priority - a.renderer.priority || b.length - a.length)
        .map(({ renderer }) => renderer);
      const renderer =
        preferred === null
          ? undefined
          : (candidates.find((view) => view.identity === preferred) ?? candidates[0]);
      const changed =
        next !== current ||
        content !== snapshot.data ||
        pending !== snapshot.pending ||
        navigation !== input.tab?.navigation.revision ||
        record !== input.tab?.recordSignal ||
        renderer !== document.renderer;
      if (next !== current) {
        entry.resources = [];
        current = next;
      }
      content = snapshot.data;
      pending = snapshot.pending;
      navigation = input.tab?.navigation.revision;
      record = input.tab?.recordSignal;
      if (
        changed ||
        candidates.length !== document.candidates.length ||
        candidates.some((view, index) => view !== document.candidates[index])
      ) {
        if (changed) {
          generation.abort();
          generation = new AbortController();
        }
        document = { candidates, renderer, revision: changed ? revision() : document.revision };
        notifications.notify();
      }
      source.setActive(input.active);
      if (record !== commandsRecord) {
        commandsRecord = record;
        releaseCommands?.();
        releaseCommands = input.tab?.actions.bindCommands(
          {
            refresh: () => {
              void source.refresh();
            },
          },
          signal,
        );
      }
    };
    sync();
    const releases = [owner.subscribe(sync), source.subscribe(sync), renderers.subscribe(sync)];
    dependencies.set(signal, entry);
    signal.addEventListener(
      'abort',
      () => {
        releases.forEach((release) => release());
        releaseCommands?.();
        generation.abort();
        dependencies.delete(signal);
      },
      { once: true },
    );
    const addResource = (resource: PreviewResource) => {
      if (!signal.aborted && !entry.resources.some((item) => identity(item) === identity(resource)))
        entry.resources = [...entry.resources, resource];
    };
    return {
      hooks: {
        content: source,
        filesAvailable,
        workspaces: ctx.miniWorkspaces,
        document: { getSnapshot: () => document, subscribe: notifications.subscribe },
      },
      Markdown: ctx.miniMarkdown.View,
      reload: source.refresh,
      address: () => identity(owner.getSnapshot().resource),
      selectRenderer(key: string | null) {
        preferred = key;
        sync();
      },
      download: () => downloadFile(ctx, owner.getSnapshot().resource, signal),
      copyFile: () => copyFileText(ctx, owner.getSnapshot().resource, signal),
      addResource,
      setResources: (resources: readonly PreviewResource[]) => {
        if (!signal.aborted) entry.resources = [...resources];
      },
      async readOriginal(consumer: AbortSignal, resource = owner.getSnapshot().resource) {
        consumer.throwIfAborted();
        addResource(resource);
        const reading = AbortSignal.any([signal, consumer]);
        const data = await readOriginal(ctx, resource, reading);
        reading.throwIfAborted();
        return bytes(data);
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
  const conversionIds = new WeakMap<object, number>();
  const pdfs = createResourceProvider(
    {
      key({
        body,
        converter,
      }: {
        body: DocumentBodyOwner;
        converter: Context['miniOfficeConversion'] | undefined;
      }) {
        if (converter && !conversionIds.has(converter)) conversionIds.set(converter, ++nextRevision);
        return body.revision.id + ':' + (converter ? conversionIds.get(converter) : 'pdf');
      },
      async load({ body, converter }, consumer): Promise<OfficePdfContent> {
        const signal = AbortSignal.any([consumer, body.revision.signal]);
        signal.throwIfAborted();
        const result =
          extension(nameOf(body.resource)) === 'pdf'
            ? { data: await body.readOriginal(signal), mimeType: 'application/pdf' as const }
            : await converter!.convert(body, signal);
        signal.throwIfAborted();
        return result;
      },
    },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );
  const PdfFallback = slots.bind(
    (
      owner: Observable<
        SlotViewProps<'session-maybe'> & {
          body: DocumentBodyOwner;
          pathOwner: DocumentPathOwner | undefined;
        }
      >,
      signal,
    ) => ({
      hooks: {
        pdf: pdfs.follow(
          {
            getSnapshot() {
              const { body } = owner.getSnapshot();
              const converter = ctx.get('miniOfficeConversion');
              return extension(nameOf(body.resource)) === 'pdf' || converter
                ? { body, converter }
                : undefined;
            },
            subscribe(notify) {
              const release = owner.subscribe(notify);
              const service = ctx.on('internal/service', (name) => {
                if (name === 'miniOfficeConversion') notify();
              });
              return () => {
                release();
                service();
              };
            },
          },
          signal,
        ),
      },
    }),
    'preview',
  )(({ body, pathOwner, usePdf, t, formatError }) => {
    const { data, pending, error } = usePdf((value) => value);
    if (pending)
      return (
        <p className="hint" role="status">
          {t('loadingPreview')}
        </p>
      );
    if (error !== undefined)
      return (
        <p className="form-error" role="status">
          {formatError(error)}
        </p>
      );
    const fallback = <Unavailable pathOwner={pathOwner} t={t} />;
    return data ? (
      <Slot
        name="sidebar.right.tab.document.office.pdf"
        entryKey="office"
        owner={{ ...body, content: { kind: 'bytes', ...data } }}
        signal={body.revision.signal}
        fallback={fallback}
      />
    ) : (
      fallback
    );
  });
  slots.registerFactory(
    'sidebar.document.preview',
    slots.bind((owner: Observable<FactoryViewProps<'sidebar.document.preview'>>, signal) => {
      const preview = injectPreview(owner, signal);
      return {
        ...preview,
        hooks: { ...preview.hooks, native: slots.outlet('sidebar.right.tab.document.office.native') },
        Navigator: slots.factory('sidebar.files.navigator'),
        Toggle: slots.factory('sidebar.files.navigator.toggle'),
      };
    }, 'preview')(function DocumentPreview(props) {
      const {
        resource,
        active,
        tab,
        signal,
        pane = 'right',
        useContent,
        useFilesAvailable,
        useWorkspaces,
        useNative,
        useDocument,
        Navigator,
        Toggle,
        reload,
        browse,
        openFile,
        readOriginal,
        addResource,
        setResources,
        address,
        selectRenderer,
        t,
        text,
        formatError,
      } = props;
      const { data, pending, error } = useContent((value) => value);
      const files = useFilesAvailable((value) => value);
      const workspace = useWorkspaces((values) =>
        resource.kind === 'workspace' ? values.find((item) => item.id === resource.workspaceId) : undefined,
      );
      const nativeEntry = useNative((entries) => entries[0]);
      const { revision, renderer, candidates } = useDocument((value) => value);
      const content = useMemo(
        () => (data?.kind === 'bytes' ? { ...data, data: bytes(data.data) } : data),
        [data],
      );
      const [showSource, setShowSource] = useState(false);
      const [wrap, setWrap] = useState(false);
      const [actionError, setActionError] = useState<unknown>();
      const [reported, setReported] = useState<{ data: PreviewContent | undefined; message: unknown }>();
      const report = useCallback((message: unknown) => setReported({ data, message }), [data]);
      const [unavailable, setUnavailable] = useState<number>();
      const nativeUnavailable = useCallback(() => {
        if (!revision.signal.aborted && nativeEntry && !nativeEntry.signal.aborted)
          setUnavailable(revision.id);
      }, [revision, nativeEntry]);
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
      const nativeFormat = /^(?:docx|xlsx|pptx)$/.test(ext);
      const native = nativeFormat && nativeEntry && unavailable !== revision.id;
      let pathOwner;
      if (resource.kind === 'workspace' && workspace) {
        pathOwner = {
          resource,
          workspaceId: resource.workspaceId,
          absolutePath: workspace.path.replace(/[\\/]$/, '') + '/' + resource.path,
          tab,
          revision,
          rendererId: renderer?.identity,
        };
      }
      let status = '';
      if (pending) status = t('loadingFile');
      else if (error !== undefined) status = formatError(error);
      else if (reported?.data === data) status = formatError(reported?.message);
      else if (data?.kind === 'text' && data.truncated) status = t('byteLimit');
      else if (data?.kind === 'directory' && !files) status = t('browseUnavailable');
      const unavailableView = <Unavailable pathOwner={pathOwner} t={t} />;
      let body: DocumentBodyOwner | undefined;
      if (content && !pending)
        body = {
          resource,
          resourceAddress: address(),
          content,
          revision,
          rendererId: renderer?.identity,
          tab,
          active,
          wrap,
          scrollportRef,
          readOriginal: (consumer, dependency = resource) =>
            readOriginal(AbortSignal.any([consumer, revision.signal]), dependency),
          reload,
          addResource,
          setResources,
        };
      let fallback = unavailableView;
      if (body && office) {
        let converted = (
          <PdfFallback body={body} pathOwner={pathOwner} scope={props.scope} signal={revision.signal} />
        );
        if (/^(?:xls|xlsx|ods)$/.test(ext))
          converted = (
            <Slot
              name="sidebar.right.tab.document.office.spreadsheet"
              entryKey="office"
              owner={body}
              signal={revision.signal}
              fallback={unavailableView}
            />
          );
        fallback = converted;
        if (native)
          fallback = (
            <Slot
              name="sidebar.right.tab.document.office.native"
              owner={{ ...body, onNativeUnavailable: nativeUnavailable }}
              signal={revision.signal}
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
                {candidates.length > 0 && (
                  <Select
                    label={t('documentViewer')}
                    signal={signal}
                    variant="quiet"
                    value={renderer?.identity ?? null}
                    onChange={selectRenderer}
                    options={[
                      { value: null, label: t('defaultViewer') },
                      ...candidates.map((view) => ({
                        value: view.identity,
                        label: text(view.metadata.title),
                      })),
                    ]}
                  />
                )}
                {body && renderer && (
                  <Slot
                    name="sidebar.right.tab.document.action"
                    entryKey={renderer.identity}
                    owner={body}
                    signal={revision.signal}
                  />
                )}
                {body && nativeFormat && (
                  <Slot
                    name="sidebar.right.tab.document.office.native.action"
                    owner={body}
                    signal={revision.signal}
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
              {body &&
                (renderer ? (
                  <Slot
                    name="sidebar.right.tab.document"
                    entryKey={renderer.identity}
                    owner={body}
                    signal={revision.signal}
                    fallback={fallback}
                  />
                ) : (
                  fallback
                ))}
            </div>
          </div>
        </section>
      );
    }),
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
    'preview',
  )(function MediaDialog(props) {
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
  });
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
  const TabView = ({ signal: _signal, scope: _scope, ...tab }: RightTabViewProps<PreviewResource>) => (
    <Preview resource={tab.data} tab={tab} active={tab.active} />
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
      'preview',
    )(({ useModal, t }) => {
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
    }),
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
