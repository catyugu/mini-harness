import './style.css';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createResourceProvider, type ResourceSnapshot } from '@mini-harness/ui-runtime/resource';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps, SnapshotSelector, PropsLocale } from '@mini-harness/ui-slots/browser/api';
import type { RightTabViewProps } from '@mini-harness/ui-layout/browser/api';
import { en, zh } from './locale.ts';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import type { MountMarkdown } from '@mini-harness/ui-markdown';
import { actionFeedbackMs, Button, FileTypeIcon, IconButton, ModalDialog } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { codeExtensions, extension } from '@mini-harness/workspaces/file-type';
import type { PreviewResource, PreviewTarget } from '@mini-harness/file-preview/preview';
import type {} from '@mini-harness/files/tree';
import { imageMime, mediaType, type PreviewContent } from '@mini-harness/file-preview/content';
import { blobUrl, copyFileText, downloadFile, fetchContent, nameOf } from './content.ts';
import { bindMarkdownNavigation, workspaceLinkPath } from '@mini-harness/workspaces/navigation';
import { Source } from './source.tsx';

interface PreviewProps extends PropsLocale<'preview'> {
  resource: PreviewResource;
  mountMarkdown: MountMarkdown;
  signal: AbortSignal;
  active: boolean;
  useContent: SnapshotSelector<ResourceSnapshot<PreviewContent>>;
  useFilesAvailable: SnapshotSelector<boolean>;
  refresh(): void;
  download(): Promise<void>;
  copyFile(): Promise<void>;
  browse(path: string): void;
  openRelative(path: string): void;
}

function FileActions({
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
  const [copyState, setCopyState] = useState<'idle' | 'pending' | 'copied'>('idle');
  const [downloading, setDownloading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <>
      <IconButton
        label={t('downloadFile')}
        name="download"
        disabled={downloading}
        onClick={async () => {
          if (signal.aborted) return;
          setDownloading(true);
          report('');
          try {
            await download();
          } catch (error) {
            if (!signal.aborted) report(error);
          } finally {
            if (!signal.aborted) setDownloading(false);
          }
        }}
      />
      {copy && (
        <IconButton
          label={t(copyState === 'copied' ? 'copied' : 'copyFile')}
          name={copyState === 'copied' ? 'check' : 'copy'}
          disabled={copyState === 'pending'}
          onClick={async () => {
            if (signal.aborted) return;
            clearTimeout(timer.current);
            setCopyState('pending');
            report('');
            try {
              await copyFile();
              if (signal.aborted) return;
              setCopyState('copied');
              timer.current = setTimeout(() => setCopyState('idle'), actionFeedbackMs);
            } catch (error) {
              if (!signal.aborted) {
                report(error);
                setCopyState('idle');
              }
            }
          }}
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
    <img ref={image} className="file-preview-media" alt={name} onError={fail} />
  ) : (
    <video ref={video} className="file-preview-media" aria-label={name} controls playsInline onError={fail} />
  );
}

function TextPreview({
  resource,
  signal,
  openRelative,
  t,
  mountMarkdown,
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
  const body = content;
  const ext = extension(nameOf(resource));
  useLayoutEffect(() => {
    if (!markdown) return;
    const content = rendered.current!;
    const own = new AbortController();
    const renderer = mountMarkdown(
      content,
      AbortSignal.any([signal, own.signal]),
      resource.kind === 'workspace' ? workspaceLinkPath : undefined,
    );
    renderer.render(body);
    bindMarkdownNavigation(content, AbortSignal.any([signal, own.signal]), {
      open(path) {
        if (resource.kind !== 'workspace') {
          report({ en: 'Relative links require a workspace file.', zh: '相对链接需要基于工作区文件。' });
          return;
        }
        openRelative(path);
      },
      labels: { invalidLink: t('invalidLink'), anchorsUnsupported: t('anchorsUnsupported') },
      report,
    });
    return () => own.abort();
  }, [markdown, report, resource, signal, body, openRelative, t, mountMarkdown, localeRevision]);
  return (
    <>
      <div hidden={markdown && !showSource}>
        <Source content={body} highlight={codeExtensions.has(ext)} notice={t('lineLimit')} />
      </div>
      {markdown && <div ref={rendered} hidden={showSource} />}
    </>
  );
}

function SidebarView(props: PreviewProps) {
  const { resource, signal, useContent, useFilesAvailable, refresh, browse, t, formatError } = props;
  const name = nameOf(resource);
  const { data, pending, error } = useContent((value) => value);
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
      <header className="file-preview-header">
        <FileTypeIcon path={path} kind={data?.kind === 'directory' ? 'folder' : 'file'} />
        <span title={path}>{path}</span>
        {markdown && (
          <IconButton
            label={t(showSource ? 'viewRendered' : 'viewSource')}
            name={showSource ? 'eye' : 'code'}
            onClick={() => setShowSource(!showSource)}
          />
        )}
        {resource.kind === 'workspace' && (
          <IconButton label={t('refreshFile')} name="refresh" onClick={refresh} />
        )}
        {data && data.kind !== 'directory' && (
          <FileActions {...props} copy={data.kind === 'text'} report={setActionError} />
        )}
      </header>
      <p className="form-error" role="status">
        {actionError ? formatError(actionError) : null}
      </p>
      <p className="hint" role="status">
        {status}
      </p>
      {data?.kind === 'directory' && files && resource.kind === 'workspace' && (
        <Button
          variant="quiet"
          onClick={() => {
            if (!signal.aborted) browse(path);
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
  const closeButton = useRef<HTMLButtonElement>(null);
  const [actual, setActual] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [actionError, setActionError] = useState<unknown>();
  const { data, error, pending } = useContent((value) => value);
  const name = nameOf(resource);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const restore = document.activeElement;
    dialog.showModal();
    closeButton.current?.focus();
    return () => {
      dialog.close();
      if (restore instanceof HTMLElement && restore.isConnected) restore.focus();
    };
  }, []);
  let status = '';
  if (pending) status = t('loadingPreview');
  else if (error !== undefined) status = formatError(error);
  else if (data?.kind !== 'bytes') status = t('noMedia');
  else if (mediaError) status = t('mediaFailed');
  return (
    <dialog
      ref={ref}
      className="file-media-dialog"
      aria-label={name}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className={'file-media-viewport' + (actual ? ' actual-size' : '')}>
        <p className="form-error" role="status">
          {actionError ? formatError(actionError) : null}
        </p>
        <div className="file-media-content">
          {status ? (
            <p role="status">{status}</p>
          ) : (
            data?.kind === 'bytes' && (
              <Media {...data} name={name} signal={signal} fail={() => setMediaError(true)} />
            )
          )}
        </div>
      </div>
      <div className="file-media-controls">
        {!status && data?.kind === 'bytes' && imageMime.test(data.mimeType) && (
          <Button variant="quiet" aria-pressed={actual} onClick={() => setActual(!actual)}>
            {t(actual ? 'fitWindow' : 'actualSize')}
          </Button>
        )}
        <FileActions {...props} report={setActionError} />
        <IconButton ref={closeButton} label={t('closePreview')} name="close" onClick={close} />
      </div>
    </dialog>
  );
}

function previewTarget(resource: PreviewResource, owner?: string): PreviewTarget {
  if (resource.kind === 'workspace') return { kind: 'tab', owner: resource.workspaceId } as const;
  if (mediaType(resource.name, resource.mimeType)) return { kind: 'media' } as const;
  return owner ? ({ kind: 'tab', owner } as const) : ({ kind: 'dialog' } as const);
}

function setup(ctx: Context) {
  ctx.locale.register('preview', { en, zh });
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
  const filesAvailable = {
    getSnapshot: () => Boolean(ctx.get('miniFileTree')),
    subscribe: (notify: () => void) =>
      ctx.on('internal/service', (name) => {
        if (name === 'miniFileTree') notify();
      }),
  };
  const injectPreview = (owner: { resource: PreviewResource; signal: AbortSignal; active: boolean }) => {
    const { resource, signal } = owner;
    const source = sources.acquire(resource, signal);
    source.setActive(owner.active);
    return {
      hooks: { content: source, filesAvailable },
      mountMarkdown: ctx.miniMarkdown.mount,
      refresh: source.refresh,
      download: () => downloadFile(ctx, resource, signal),
      copyFile: () => copyFileText(ctx, resource, signal),
      browse: (path: string) => {
        if (resource.kind === 'workspace' && !signal.aborted) ctx.get('miniFileTree')?.open(path, resource);
      },
      openRelative: (path: string) => {
        if (resource.kind === 'workspace' && !signal.aborted)
          ctx.miniFilePreview.open({
            ...resource,
            path: path.startsWith('/')
              ? '.' + path
              : resource.path.slice(0, resource.path.lastIndexOf('/') + 1) + path,
          });
      },
    };
  };
  const Sidebar = ctx.miniSlots.bind(injectPreview, SidebarView, 'preview');
  const MediaDialog = ctx.miniSlots.bind(
    (owner: { resource: PreviewResource; signal: AbortSignal; active: boolean; close(): void }) =>
      injectPreview(owner),
    MediaDialogView,
    'preview',
  );
  const TabView = ctx.miniSlots.bind(
    (owner: RightTabViewProps<PreviewResource>) => ({
      resource: owner.data,
      ...injectPreview({ resource: owner.data, signal: owner.signal, active: owner.active }),
    }),
    SidebarView,
    'preview',
  );
  const lifetime = ctx.fiber.signal;
  const tab = ctx.miniTabs.register<PreviewResource>('file-preview.resource', {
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
    Title({ data, title }) {
      return (
        <>
          <FileTypeIcon path={data.kind === 'workspace' ? data.path : data.name} />
          {title}
        </>
      );
    },
    View: TabView,
  });
  const { subscribe, notify } = createNotifier(lifetime, (error) => ctx.logger.error(error));
  let nextId = 0;
  let modal:
    | { id: number; resource: PreviewResource; kind: 'media' | 'dialog'; signal: AbortSignal; close(): void }
    | undefined;
  const read = () => modal;
  ctx.on('layout/tab-scope-changed', () => modal?.close());
  const Dialog = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({ hooks: { modal: { getSnapshot: read, subscribe } } }),
    function PreviewDialog({ useModal, t }) {
      const current = useModal((value) => value);
      if (!current) return null;
      if (current.kind === 'dialog')
        return (
          <ModalDialog
            key={current.id}
            title={nameOf(current.resource)}
            closeLabel={t('closePreview')}
            className="file-preview-dialog"
            close={current.close}
          >
            <Sidebar resource={current.resource} signal={current.signal} active />
          </ModalDialog>
        );
      return (
        <MediaDialog
          key={current.id}
          resource={current.resource}
          signal={current.signal}
          active
          close={current.close}
        />
      );
    },
    'preview',
  );
  ctx.miniSlots.register('dialog.root', Dialog, { key: 'file-preview' });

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

export default {
  inject: ['miniTabs', 'miniProjections', 'miniSlots', 'miniSessions', 'miniMarkdown', 'locale'],
  provide: ['miniFilePreview'],
  apply: setup,
};
