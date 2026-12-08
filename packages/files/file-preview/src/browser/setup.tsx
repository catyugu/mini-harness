import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useFileRead, type WorkspaceView } from '@mini-harness/workspaces/browser/file-views';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import { renderMarkdown } from '@mini-harness/ui-markdown';
import { actionFeedbackMs, Button, IconButton } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { codeExtensions, extension, imageMime, type PreviewContent } from '../shared/content.ts';
import type { PreviewPlacement, PreviewResource } from './api.ts';
import { blobUrl, copyFileText, downloadFile, fetchContent, nameOf } from './content.ts';
import { bindMarkdownNavigation, workspaceLinkIcon } from './navigation.ts';
import { Source } from './source.tsx';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

interface PreviewProps {
  ctx: Context;
  resource: PreviewResource;
  workspaceId: string;
  signal: AbortSignal;
  sessionId?: string;
}

function FileActions({
  ctx,
  resource,
  workspaceId,
  sessionId,
  signal,
  copy,
  report,
}: PreviewProps & {
  copy?: boolean;
  report(message: string): void;
}) {
  const [copyState, setCopyState] = useState<'idle' | 'pending' | 'copied'>('idle');
  const [downloading, setDownloading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <>
      <IconButton
        label="Download file"
        name="download"
        disabled={downloading}
        onClick={async () => {
          if (signal.aborted) return;
          setDownloading(true);
          report('');
          try {
            await downloadFile(
              ctx,
              resource,
              sessionId === undefined ? { workspaceId } : { workspaceId, sessionId },
              signal,
            );
          } catch (error) {
            if (!signal.aborted) report(errorText(error));
          } finally {
            if (!signal.aborted) setDownloading(false);
          }
        }}
      />
      {copy && (
        <IconButton
          label={copyState === 'copied' ? 'Copied' : 'Copy file'}
          name={copyState === 'copied' ? 'check' : 'copy'}
          disabled={copyState === 'pending'}
          onClick={async () => {
            if (signal.aborted) return;
            clearTimeout(timer.current);
            setCopyState('pending');
            report('');
            try {
              await copyFileText(
                ctx,
                resource,
                sessionId === undefined ? { workspaceId } : { workspaceId, sessionId },
                signal,
              );
              if (signal.aborted) return;
              setCopyState('copied');
              timer.current = setTimeout(() => setCopyState('idle'), actionFeedbackMs);
            } catch (error) {
              if (!signal.aborted) {
                report(errorText(error));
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
  ctx,
  resource,
  workspaceId,
  signal,
  text,
  showSource,
  markdown,
  report,
}: PreviewProps & {
  text: string;
  showSource: boolean;
  markdown: boolean;
  report(message: string): void;
}) {
  const rendered = useRef<HTMLDivElement>(null);
  const ext = extension(nameOf(resource));
  useLayoutEffect(() => {
    if (!markdown) return;
    const content = rendered.current!;
    const own = new AbortController();
    renderMarkdown(content, text, resource.kind === 'workspace' ? workspaceLinkIcon : undefined);
    bindMarkdownNavigation(content, AbortSignal.any([signal, own.signal]), {
      open(path) {
        if (resource.kind !== 'workspace') {
          report('Relative links require a workspace file.');
          return;
        }
        const target = path.startsWith('/')
          ? '.' + path
          : resource.path.slice(0, resource.path.lastIndexOf('/') + 1) + path;
        ctx.miniFilePreview.open({ kind: 'workspace', workspaceId, path: target }, 'sidebar');
      },
      report,
    });
    return () => own.abort();
  }, [ctx, markdown, report, resource, signal, text, workspaceId]);
  return (
    <>
      <div hidden={markdown && !showSource}>
        <Source content={text} highlight={codeExtensions.has(ext)} />
      </div>
      {markdown && <div ref={rendered} hidden={showSource} />}
    </>
  );
}

function Sidebar(props: PreviewProps & { active: boolean }) {
  const { ctx, resource, workspaceId, signal, active } = props;
  const name = nameOf(resource);
  const fetch = useCallback(
    (request: AbortSignal) => fetchContent(ctx, resource, { workspaceId }, request),
    [ctx, resource, workspaceId],
  );
  const { snapshot, refresh } = useFileRead(
    ctx,
    signal,
    active,
    fetch,
    resource.kind === 'workspace' ? workspaceId : undefined,
  );
  const data = 'data' in snapshot ? snapshot.data : undefined;
  const [showSource, setShowSource] = useState(false);
  const [actionError, setActionError] = useState('');
  const [reported, setReported] = useState<{ data: PreviewContent | undefined; message: string }>();
  const report = useCallback((message: string) => setReported({ data, message }), [data]);
  const path = resource.kind === 'workspace' ? resource.path : name;
  const ext = extension(name);
  const markdown = data?.kind === 'text' && (ext === 'md' || ext === 'markdown');
  const files = ctx.get('miniFileTree');
  const status =
    snapshot.state === 'loading' || snapshot.state === 'refreshing'
      ? 'Loading file…'
      : ((snapshot.state === 'failed' ? snapshot.error : undefined) ??
        (reported && reported.data === data ? reported.message : undefined) ??
        (data?.kind === 'binary'
          ? 'Preview unavailable for this file.'
          : data?.kind === 'text' && data.truncated
            ? 'Preview shows the first 512 KiB.'
            : data?.kind === 'directory' && !files
              ? 'Workspace file browsing is unavailable.'
              : ''));
  return (
    <section>
      <header className="file-preview-header">
        <span title={path}>{path}</span>
        {markdown && (
          <IconButton
            label={showSource ? 'View rendered' : 'View source'}
            name={showSource ? 'eye' : 'code'}
            onClick={() => setShowSource(!showSource)}
          />
        )}
        {resource.kind === 'workspace' && (
          <IconButton label="Refresh file" name="refresh" onClick={refresh} />
        )}
        {data && data.kind !== 'directory' && (
          <FileActions {...props} copy={data.kind === 'text'} report={setActionError} />
        )}
      </header>
      <p className="form-error" role="status">
        {actionError}
      </p>
      <p className="hint" role="status">
        {status}
      </p>
      {data?.kind === 'directory' && files && resource.kind === 'workspace' && (
        <Button
          variant="quiet"
          onClick={() => {
            if (!signal.aborted) files.open(path, { workspaceId });
          }}
        >
          Browse directory
        </Button>
      )}
      {data?.kind === 'bytes' && (
        <Media {...data} name={name} signal={signal} fail={() => report('This media could not be played.')} />
      )}
      {data?.kind === 'text' && (
        <TextPreview
          {...props}
          text={data.text}
          showSource={showSource}
          markdown={markdown}
          report={report}
        />
      )}
    </section>
  );
}

function MediaDialog(props: PreviewProps & { close(): void }) {
  const { ctx, resource, workspaceId, sessionId, signal, close } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [actual, setActual] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [actionError, setActionError] = useState('');
  const fetch = useCallback(
    (request: AbortSignal) =>
      fetchContent(
        ctx,
        resource,
        sessionId === undefined ? { workspaceId } : { workspaceId, sessionId },
        request,
      ),
    [ctx, resource, workspaceId, sessionId],
  );
  const { snapshot } = useFileRead(ctx, signal, true, fetch);
  const data = 'data' in snapshot ? snapshot.data : undefined;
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
  const status =
    snapshot.state === 'loading' || snapshot.state === 'refreshing'
      ? 'Loading preview…'
      : ((snapshot.state === 'failed' ? snapshot.error : undefined) ??
        (data?.kind !== 'bytes'
          ? 'This file has no media preview.'
          : mediaError
            ? 'This media could not be played.'
            : ''));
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
          {actionError}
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
            {actual ? 'Fit to window' : 'Actual size'}
          </Button>
        )}
        <FileActions {...props} report={setActionError} />
        <IconButton ref={closeButton} label="Close preview" name="close" onClick={close} />
      </div>
    </dialog>
  );
}

function setup(ctx: Context) {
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
          return { kind, workspaceId, sessionId, id, name, mimeType };
      },
    },
    title: nameOf,
    View({ data: resource, scope: workspaceId, signal, active }) {
      return (
        <Sidebar ctx={ctx} resource={resource} workspaceId={workspaceId} signal={signal} active={active} />
      );
    },
  });
  const events = new EventTarget();
  const subscribe = (notify: () => void) => {
    events.addEventListener('change', notify);
    return () => events.removeEventListener('change', notify);
  };
  let nextId = 0;
  let modal:
    | { id: number; resource: PreviewResource; scope: WorkspaceView; signal: AbortSignal; close(): void }
    | undefined;
  const read = () => modal;
  ctx.on('layout/tab-scope-changed', () => modal?.close());
  ctx.miniSlots.register('dialog.root', function PreviewDialog() {
    const current = useSyncExternalStore(subscribe, read);
    return current ? (
      <MediaDialog
        key={current.id}
        ctx={ctx}
        resource={current.resource}
        {...current.scope}
        signal={current.signal}
        close={current.close}
      />
    ) : null;
  });
  function open(resource: PreviewResource, placement: PreviewPlacement) {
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
    const workspaceId = resource.workspaceId;
    const sessionId = resource.kind === 'workspace' ? undefined : resource.sessionId;
    const scope = sessionId === undefined ? { workspaceId } : { workspaceId, sessionId };
    const signal = resource.kind === 'memory' ? AbortSignal.any([lifetime, resource.signal]) : lifetime;
    if (signal.aborted) return;
    if (placement === 'sidebar') {
      const key =
        resource.kind === 'workspace'
          ? resource.path
          : resource.kind === 'attachment'
            ? resource.sessionId + ':' + resource.id
            : resource.key;
      tab.open({
        owner: workspaceId,
        key: resource.kind + ':' + key,
        data: resource,
        ...(resource.kind === 'memory' ? { signal } : {}),
      });
      return;
    }

    modal?.close();
    const controller = new AbortController();
    const own = AbortSignal.any([controller.signal, signal]);
    const request = { id: nextId++, resource, scope, signal: own, close: () => controller.abort() };
    modal = request;
    own.addEventListener(
      'abort',
      () => {
        if (modal !== request) return;
        modal = undefined;
        events.dispatchEvent(new Event('change'));
      },
      { once: true },
    );
    events.dispatchEvent(new Event('change'));
  }
  ctx.provide('miniFilePreview', { open });
}

export default {
  inject: ['miniTabs', 'miniProjections', 'miniSlots'],
  provide: ['miniFilePreview'],
  apply: setup,
};
