import { refreshOnFileChange } from '@mini-harness/workspaces/browser/file-views';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import { renderMarkdown } from '@mini-harness/ui-markdown';
import { button, dialog as uiDialog, iconButton, setIconButtonContent } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { codeExtensions, extension } from '../shared/content.ts';
import { previewTarget, type PreviewResource } from './api.ts';
import { copyFileText, downloadFile, fetchContent, nameOf } from './content.ts';
import { mediaDialog, mediaElement } from './media.ts';
import { bindMarkdownNavigation, workspaceLinkIcon } from './navigation.ts';
import { source } from './source.ts';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function fileActionStatus() {
  const status = document.createElement('p');
  status.className = 'form-error';
  status.setAttribute('role', 'status');
  return status;
}

function downloadButton(ctx: Context, resource: PreviewResource, signal: AbortSignal, status: HTMLElement) {
  const download = iconButton('Download file', 'download');
  download.onclick = async () => {
    download.disabled = true;
    status.textContent = '';
    try {
      await downloadFile(ctx, resource, signal);
    } catch (error) {
      if (!signal.aborted) status.textContent = errorText(error);
    } finally {
      if (!signal.aborted) download.disabled = false;
    }
  };
  return download;
}

function fileContent(ctx: Context, resource: PreviewResource, signal: AbortSignal) {
  const name = nameOf(resource);
  const root = document.createElement('section');
  const toolbar = document.createElement('header');
  toolbar.className = 'file-preview-header';
  const label = document.createElement('span');
  label.textContent = label.title = resource.kind === 'workspace' ? resource.path : name;
  const mode = iconButton('View source', 'code');
  mode.hidden = true;
  const refresh = iconButton('Refresh file', 'refresh');
  refresh.hidden = resource.kind !== 'workspace';
  const status = document.createElement('p');
  status.className = 'hint';
  status.setAttribute('role', 'status');
  const actionStatus = fileActionStatus();
  const download = downloadButton(ctx, resource, signal, actionStatus);
  download.hidden = true;
  const copy = iconButton('Copy file', 'copy');
  copy.hidden = true;
  toolbar.append(label, mode, download, refresh, copy);
  const content = document.createElement('div');
  root.append(toolbar, actionStatus, status, content);
  bindMarkdownNavigation(content, signal, {
    open(path) {
      if (resource.kind !== 'workspace') {
        status.textContent = 'Relative links require a workspace file.';
        return;
      }
      const target = path.startsWith('/')
        ? '.' + path
        : resource.path.slice(0, resource.path.lastIndexOf('/') + 1) + path;
      ctx.miniFilePreview.open({ ...resource, path: target });
    },
    report(message) {
      status.textContent = message;
    },
  });
  let request: AbortController;
  let showSource = false;
  let copyFeedback: ReturnType<typeof setTimeout> | undefined;
  signal.addEventListener('abort', () => clearTimeout(copyFeedback), { once: true });
  copy.onclick = async () => {
    clearTimeout(copyFeedback);
    setIconButtonContent(copy, 'Copy file', 'copy');
    copy.disabled = true;
    actionStatus.textContent = '';
    try {
      await copyFileText(ctx, resource, signal);
      if (signal.aborted) return;
      setIconButtonContent(copy, 'Copied', 'check');
      copyFeedback = setTimeout(() => setIconButtonContent(copy, 'Copy file', 'copy'), 1500);
    } catch (error) {
      if (!signal.aborted) actionStatus.textContent = errorText(error);
    } finally {
      if (!signal.aborted) copy.disabled = false;
    }
  };

  async function load() {
    request?.abort();
    request = new AbortController();
    const lifetime = AbortSignal.any([signal, request.signal]);
    status.textContent = 'Loading file…';
    try {
      const preview = await fetchContent(ctx, resource, lifetime);
      if (lifetime.aborted) return;
      status.textContent = '';
      content.replaceChildren();
      mode.hidden = true;
      download.hidden = preview.kind === 'directory';
      copy.hidden = preview.kind !== 'text';
      if (preview.kind === 'directory') {
        const files = ctx.get('miniFileTree');
        if (resource.kind === 'workspace' && files) {
          const browse = button('Browse directory', 'quiet');
          browse.onclick = () => files.open(resource.path, resource);
          content.append(browse);
        } else status.textContent = 'Workspace file browsing is unavailable.';
      } else if (preview.kind === 'bytes') {
        const media = mediaElement(preview.data, preview.mimeType, name, lifetime);
        media.addEventListener(
          'error',
          () => {
            status.textContent = 'This media could not be played.';
          },
          { signal: lifetime },
        );
        content.append(media);
      } else if (preview.kind === 'binary') {
        status.textContent = 'Preview unavailable for this file.';
      } else {
        const ext = extension(name);
        const code = source(preview.text, codeExtensions.has(ext));
        content.append(code);
        if (preview.truncated) status.textContent = 'Preview shows the first 512 KiB.';
        if (ext === 'md' || ext === 'markdown') {
          const markdown = document.createElement('div');
          renderMarkdown(
            markdown,
            preview.text,
            resource.kind === 'workspace' ? workspaceLinkIcon : undefined,
          );
          content.append(markdown);
          mode.hidden = false;
          const renderMode = () => {
            code.hidden = !showSource;
            markdown.hidden = showSource;
            if (showSource) setIconButtonContent(mode, 'View rendered', 'eye');
            else setIconButtonContent(mode, 'View source', 'code');
          };
          mode.onclick = () => {
            showSource = !showSource;
            renderMode();
          };
          renderMode();
        }
      }
    } catch (error) {
      if (!lifetime.aborted) {
        content.replaceChildren();
        mode.hidden = download.hidden = copy.hidden = true;
        status.textContent = errorText(error);
      }
    }
  }
  refresh.onclick = () => void load();
  if (resource.kind === 'workspace') refreshOnFileChange(ctx, resource, root, signal, load);
  else if (resource.kind === 'attachment') root.addEventListener('tab-activate', load, { signal });
  void load();
  return root;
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
          return { kind, sessionId, id, name, mimeType };
      },
    },
    title: nameOf,
    create: (resource, _workspaceId, signal) => fileContent(ctx, resource, signal),
  });
  let active: AbortController | undefined;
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
      const key =
        resource.kind === 'workspace'
          ? resource.path
          : resource.kind === 'attachment'
            ? resource.sessionId + ':' + resource.id
            : resource.key;
      tab.open({
        owner: target.owner,
        key: resource.kind + ':' + key,
        data: resource,
        signal: resource.kind === 'memory' ? signal : undefined,
      });
      return;
    }

    active?.abort();
    const controller = (active = new AbortController());
    const viewSignal = AbortSignal.any([signal, controller.signal]);
    viewSignal.addEventListener(
      'abort',
      () => {
        if (active === controller) active = undefined;
      },
      { once: true },
    );
    viewSignal.addEventListener(
      'abort',
      ctx.on('layout/tab-scope-changed', () => controller.abort()),
      { once: true },
    );
    if (target.kind === 'dialog') {
      const modal = uiDialog(nameOf(resource), fileContent(ctx, resource, viewSignal));
      modal.classList.add('file-preview-dialog');
      modal.addEventListener('close', () => controller.abort(), { once: true });
      viewSignal.addEventListener(
        'abort',
        () => {
          modal.close();
          modal.remove();
        },
        { once: true },
      );
      document.body.append(modal);
      modal.showModal();
      return;
    }
    const dialog = mediaDialog(nameOf(resource), viewSignal);
    dialog.signal.addEventListener('abort', () => controller.abort(), { once: true });
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const actionStatus = fileActionStatus();
    dialog.content.before(actionStatus);
    dialog.controls.prepend(downloadButton(ctx, resource, dialog.signal, actionStatus));
    const failure = (message: string) => {
      status.textContent = message;
      dialog.content.replaceChildren(status);
    };
    void fetchContent(ctx, resource, dialog.signal)
      .then((preview) => {
        if (dialog.signal.aborted) return;
        if (preview.kind !== 'bytes') {
          failure('This file has no media preview.');
          return;
        }
        const media = mediaElement(preview.data, preview.mimeType, nameOf(resource), dialog.signal);
        media.addEventListener('error', () => failure('This media could not be played.'), {
          signal: dialog.signal,
        });
        dialog.show(media);
      })
      .catch((error) => {
        if (!dialog.signal.aborted) failure(errorText(error));
      });
  }
  ctx.provide('miniFilePreview', { open });
}

export default { inject: ['miniTabs', 'miniProjections'], provide: ['miniFilePreview'], apply: setup };
