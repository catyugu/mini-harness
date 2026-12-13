import css from './style.module.css';
import type { RightTabsPort } from '@mini-harness/ui-layout';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createResourceProvider, type ResourceProvider } from '@mini-harness/ui-runtime';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime';
import type { InjectFace, PropsLocale } from '@mini-harness/ui-slots';
import { en, zh } from './locale.ts';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces';
import { Button, FileTypeIcon, Modal, PathLabel, MarkdownText, CodeBlock } from '@mini-harness/ui-primitives';
import type { Context } from '@mini-harness/cordis';
import { codeExtensions, extension } from '@mini-harness/workspaces';
import type { PreviewResource, PreviewTarget } from '@mini-harness/file-preview';
import type { FileTreePort } from '@mini-harness/files';
import { imageMime, mediaType, previewRemote, type PreviewContent } from '@mini-harness/file-preview';
import { blobUrl, copyFileText, downloadFile, fetchContent, nameOf } from './content.ts';
import { bindMarkdownNavigation, workspaceLinkPath } from '@mini-harness/workspaces/navigation';

type PreviewProps = PropsLocale<'preview'> &
  InjectFace<ReturnType<typeof previewInjection>> & {
    resource: PreviewResource;
    signal: AbortSignal;
    active: boolean;
  };

function previewInjection(
  ctx: Context,
  sources: ResourceProvider<PreviewResource, PreviewContent>,
  filesAvailable: Observable<boolean>,
  workspace: () => Context['remote.file-preview'] | undefined,
) {
  return {
    hooks: { filesAvailable },
    keyedHooks: { content: (resource: PreviewResource | undefined) => sources.source(resource) },
    refresh: (resource: PreviewResource) => sources.refresh(resource),
    download: (resource: PreviewResource, signal: AbortSignal) =>
      downloadFile(ctx.miniSessions, workspace(), resource, signal),
    copyFile: (resource: PreviewResource, signal: AbortSignal) =>
      copyFileText(ctx.miniSessions, workspace(), resource, signal),
    browse: (resource: PreviewResource, path: string, signal: AbortSignal) => {
      if (resource.kind !== 'workspace' || signal.aborted) return;
      const files: FileTreePort | undefined = ctx.get('miniFileTree');
      files?.open(path, resource);
    },
    openRelative: (resource: PreviewResource, path: string, signal: AbortSignal) => {
      if (resource.kind === 'workspace' && !signal.aborted)
        ctx.miniFilePreview.open({
          ...resource,
          path: path.startsWith('/')
            ? '.' + path
            : resource.path.slice(0, resource.path.lastIndexOf('/') + 1) + path,
        });
    },
  };
}

function FileActions({
  resource,
  signal,
  download,
  copyFile,
  t,
  copy,
  report,
}: PreviewProps & {
  copy?: boolean;
  report(message: unknown): void;
}) {
  const [state, setState] = useState<'idle' | 'download' | 'copy' | 'copied'>('idle');
  useEffect(() => {
    if (state !== 'copied') return;
    const timer = setTimeout(() => setState('idle'), 1000);
    return () => clearTimeout(timer);
  }, [state]);
  async function run(action: 'download' | 'copy') {
    setState(action);
    report('');
    try {
      if (action === 'download') await download(resource, signal);
      else await copyFile(resource, signal);
      if (!signal.aborted) setState(action === 'copy' ? 'copied' : 'idle');
    } catch (error) {
      if (!signal.aborted) {
        report(error);
        setState('idle');
      }
    }
  }
  const pending = state === 'download' || state === 'copy';
  return (
    <>
      <Button label={t('downloadFile')} icon="download" disabled={pending} onClick={() => run('download')} />
      {copy && (
        <Button
          label={state === 'copied' ? t('copied') : t('copyFile')}
          icon={state === 'copied' ? 'check' : 'copy'}
          disabled={pending || state === 'copied'}
          onClick={() => run('copy')}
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
    const controller = new AbortController();
    node.src = blobUrl(data, mimeType, AbortSignal.any([signal, controller.signal]));
    return () => {
      if (node instanceof HTMLVideoElement) node.pause();
      node.removeAttribute('src');
      if (node instanceof HTMLVideoElement) node.load();
      controller.abort();
    };
  }, [data, mimeType, signal]);
  return imageMime.test(mimeType) ? (
    <img ref={image} className={css['file-preview-media']!} alt={name} onError={fail} />
  ) : (
    <video
      ref={video}
      className={css['file-preview-media']!}
      aria-label={name}
      controls
      playsInline
      onError={fail}
    />
  );
}

function TextPreview({
  resource,
  signal,
  openRelative,
  t,
  localeRevision,
  content,
  showSource,
  markdown,
  report,
}: PreviewProps & {
  content: string;
  showSource: boolean;
  markdown: boolean;
  report(message: unknown): void;
}) {
  const rendered = useRef<HTMLDivElement>(null);
  const labels = useMemo(
    () => ({
      code: t('code'),
      copy: t('copy'),
      copied: t('copied'),
      copyUnavailable: t('copyUnavailable'),
      table: t('markdownTable'),
    }),
    [t],
  );
  const lines = content.split('\n');
  const shown = lines.slice(0, 5000);
  const truncated = shown.length < lines.length;
  const body = truncated ? shown.join('\n') + '\n' + t('lineLimit') : content;
  const ext = extension(nameOf(resource));
  useLayoutEffect(() => {
    if (!markdown) return;
    const content = rendered.current!;
    const own = new AbortController();
    bindMarkdownNavigation(content, AbortSignal.any([signal, own.signal]), {
      open(path) {
        if (resource.kind !== 'workspace') {
          report({ en: 'Relative links require a workspace file.', zh: '相对链接需要基于工作区文件。' });
          return;
        }
        openRelative(resource, path, signal);
      },
      labels: { invalidLink: t('invalidLink'), anchorsUnsupported: t('anchorsUnsupported') },
      report,
    });
    return () => own.abort();
  }, [markdown, report, resource, signal, body, openRelative, t, localeRevision]);
  return (
    <>
      <div hidden={markdown && !showSource} data-file-source>
        <CodeBlock code={body} highlight={codeExtensions.has(ext)} lineNumbers />
      </div>
      {markdown && (
        <MarkdownText
          ref={rendered}
          text={content}
          labels={labels}
          hidden={showSource}
          {...(resource.kind === 'workspace' ? { linkPath: workspaceLinkPath } : {})}
        />
      )}
    </>
  );
}

function SidebarView(props: PreviewProps) {
  const { resource, signal, useContent, useFilesAvailable, refresh, browse, t, formatError } = props;
  const name = nameOf(resource);
  const { data, pending, error } = useContent(props.active ? resource : undefined, (value) => value);
  const [showSource, setShowSource] = useState(false);
  const [actionError, setActionError] = useState<unknown>();
  const [reported, setReported] = useState<{ data: PreviewContent | undefined; message: unknown }>();
  const report = useCallback((message: unknown) => setReported({ data, message }), [data]);
  const path = resource.kind === 'workspace' ? resource.path : name;
  const ext = extension(name);
  const markdown = data?.kind === 'text' && (ext === 'md' || ext === 'markdown');
  const files = useFilesAvailable((value) => value);
  let status = '';
  if (pending) status = t('loadingFile');
  else if (error !== undefined) status = formatError(error);
  else if (reported && reported.data === data) status = formatError(reported.message);
  else if (data?.kind === 'binary') status = t('previewUnavailable');
  else if (data?.kind === 'text' && data.truncated) status = t('byteLimit');
  else if (data?.kind === 'directory' && !files) status = t('browseUnavailable');
  return (
    <section>
      <header className={css['file-preview-header']!}>
        <FileTypeIcon path={path} kind={data?.kind === 'directory' ? 'folder' : 'file'} />
        <PathLabel path={path} />
        {markdown && (
          <Button
            label={t(showSource ? 'viewRendered' : 'viewSource')}
            icon={showSource ? 'eye' : 'code'}
            onClick={() => setShowSource(!showSource)}
          />
        )}
        {resource.kind === 'workspace' && (
          <Button label={t('refreshFile')} icon="refresh" onClick={() => refresh(resource)} />
        )}
        {data && data.kind !== 'directory' && (
          <FileActions {...props} copy={data.kind === 'text'} report={setActionError} />
        )}
      </header>
      <p className={css['file-status']!} data-error role="status">
        {actionError ? formatError(actionError) : null}
      </p>
      <p className={css['file-status']!} role="status">
        {status}
      </p>
      {data?.kind === 'directory' && files && resource.kind === 'workspace' && (
        <Button
          variant="ghost"
          onClick={() => {
            if (!signal.aborted) browse(resource, path, signal);
          }}
        >
          {t('browseDirectory')}
        </Button>
      )}
      {data?.kind === 'bytes' && (
        <Media
          {...data}
          name={name}
          signal={signal}
          fail={() => report({ en: 'This media could not be played.', zh: '无法播放此媒体。' })}
        />
      )}
      {data?.kind === 'text' && (
        <TextPreview
          {...props}
          content={data.text}
          showSource={showSource}
          markdown={markdown}
          report={report}
        />
      )}
    </section>
  );
}

function MediaDialogView(props: PreviewProps & { close(): void }) {
  const { resource, signal, close, useContent, t, formatError } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const [actual, setActual] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [actionError, setActionError] = useState<unknown>();
  const { data, error, pending } = useContent(props.active ? resource : undefined, (value) => value);
  const name = nameOf(resource);
  let status = '';
  if (pending) status = t('loadingPreview');
  else if (error !== undefined) status = formatError(error);
  else if (data?.kind !== 'bytes') status = t('noMedia');
  else if (mediaError) status = t('mediaFailed');
  return (
    <Modal open headless ref={ref} className={css['file-media-dialog']!} title={name} onClose={close}>
      <div
        data-media-preview
        className={css['file-media-viewport']! + (actual ? ` ${css['actual-size']!}` : '')}
      >
        <p className={css['media-status']!} role="status">
          {actionError ? formatError(actionError) : null}
        </p>
        <div className={css['file-media-content']!}>
          {status ? (
            <p role="status">{status}</p>
          ) : (
            data?.kind === 'bytes' && (
              <Media {...data} name={name} signal={signal} fail={() => setMediaError(true)} />
            )
          )}
        </div>
      </div>
      <div className={css['file-media-controls']!}>
        {!status && data?.kind === 'bytes' && imageMime.test(data.mimeType) && (
          <Button variant="ghost" aria-pressed={actual} onClick={() => setActual(!actual)}>
            {t(actual ? 'fitWindow' : 'actualSize')}
          </Button>
        )}
        <FileActions {...props} report={setActionError} />
        <Button
          data-modal-autofocus
          label={t('closePreview')}
          icon="close"
          onClick={() => ref.current!.close()}
        />
      </div>
    </Modal>
  );
}

function previewTarget(resource: PreviewResource, owner?: string): PreviewTarget {
  if (resource.kind === 'workspace') return { kind: 'tab', owner: resource.workspaceId } as const;
  if (mediaType(resource.name, resource.mimeType)) return { kind: 'media' } as const;
  return owner ? ({ kind: 'tab', owner } as const) : ({ kind: 'dialog' } as const);
}

export function setup(ctx: Context) {
  const tabs: RightTabsPort = ctx.miniTabs;
  let workspace: Context['remote.file-preview'] | undefined;
  ctx.locale.register('preview', { en, zh });
  function identity(resource: PreviewResource) {
    if (resource.kind === 'workspace')
      return JSON.stringify([resource.kind, resource.workspaceId, resource.path]);
    if (resource.kind === 'attachment')
      return JSON.stringify([resource.kind, resource.sessionId, resource.id]);
    return JSON.stringify([resource.kind, resource.key]);
  }
  const sources = createResourceProvider(
    {
      key: identity,
      load: (resource: PreviewResource, signal: AbortSignal) =>
        fetchContent(ctx.miniSessions, workspace, resource, signal),
    },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );

  ctx.miniProjections.register('files', {
    sync(_revision, reconnect, id) {
      return sources.invalidate(
        (resource) => resource.kind === 'workspace' && (reconnect || !id || id === resource.workspaceId),
      );
    },
  });
  const refreshFiles = () => {
    void sources.invalidate((resource) => resource.kind === 'workspace');
  };
  window.addEventListener('focus', refreshFiles, { signal: ctx.fiber.signal });
  ctx.inject({ 'remote.file-preview': previewRemote }, (owner) => {
    workspace = owner['remote.file-preview'];
    refreshFiles();
    owner.effect(() => () => {
      workspace = undefined;
      refreshFiles();
    });
  });
  const filesAvailable = {
    getSnapshot: () => Boolean(ctx.get('miniFileTree')),
    subscribe: (notify: () => void) =>
      ctx.on('internal/service', (name) => {
        if (name === 'miniFileTree') notify();
      }),
  };
  const face = previewInjection(ctx, sources, filesAvailable, () => workspace);
  const inject = () => face;
  ctx.miniSlots.inject('panel.tab', () =>
    ctx.miniSlots.register(
      { name: 'panel.tab', key: 'file-preview.resource', locale: 'preview', inject },
      function PreviewTab(props) {
        return <SidebarView {...props} resource={props.data as PreviewResource} />;
      },
    ),
  );
  ctx.miniSlots.inject('panel.tab.title', () =>
    ctx.miniSlots.register(
      { name: 'panel.tab.title', key: 'file-preview.resource' },
      function PreviewTitle({ data, title }) {
        const resource = data as PreviewResource;
        return (
          <>
            <FileTypeIcon path={resource.kind === 'workspace' ? resource.path : resource.name} />
            {title}
          </>
        );
      },
    ),
  );
  const lifetime = ctx.fiber.signal;
  const tab = tabs.register<PreviewResource>('file-preview.resource', {
    persistence: {
      save(resource) {
        if (resource.kind === 'workspace')
          return { kind: resource.kind, path: resource.path } as Record<string, string>;
        if (resource.kind === 'attachment') {
          const { kind, sessionId, id, name, mimeType } = resource;
          return { kind, sessionId, id, name, mimeType } as Record<string, string>;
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
  const { subscribe, notify } = createNotifier(lifetime, (error) => ctx.logger.error(error));
  let nextId = 0;
  let modal:
    | { id: number; resource: PreviewResource; kind: 'media' | 'dialog'; signal: AbortSignal; close(): void }
    | undefined;
  const read = () => modal;
  ctx.on('layout/tab-scope-changed', () => modal?.close());

  ctx.miniSlots.inject('dialog.root', () =>
    ctx.miniSlots.register(
      {
        name: 'dialog.root',
        id: 'file-preview',
        inject: () => ({ ...face, hooks: { ...face.hooks, modal: { getSnapshot: read, subscribe } } }),
        locale: 'preview',
      },
      function PreviewDialog({ useModal, ...props }) {
        const { t } = props;
        const current = useModal((value) => value);
        if (!current) return null;
        if (current.kind === 'dialog')
          return (
            <Modal
              open
              key={current.id}
              title={nameOf(current.resource)}
              closeLabel={t('closePreview')}
              className={css['file-preview-dialog']!}
              onClose={current.close}
            >
              <SidebarView {...props} resource={current.resource} signal={current.signal} active />
            </Modal>
          );
        return (
          <MediaDialogView
            {...props}
            key={current.id}
            resource={current.resource}
            signal={current.signal}
            active
            close={current.close}
          />
        );
      },
    ),
  );

  function open(resource: PreviewResource, owner?: string) {
    if (lifetime.aborted) return;
    if (resource.kind === 'workspace') {
      if (resource.path.endsWith('/')) {
        const files: FileTreePort | undefined = ctx.get('miniFileTree');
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
        if (modal !== request) return;
        modal = undefined;
        notify();
      },
      { once: true },
    );
    notify();
  }
  ctx.provide('miniFilePreview', { target: previewTarget, open });
}
