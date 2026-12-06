import type { Context } from 'mini-harness/cordis';
import type { LiveRecord, RunTermination } from '@mini-harness/conversation-execution/stream';
import type { ViewMessage } from '@mini-harness/conversation-execution/message';
import type {
  MessageAction,
  MessageActionContext,
  MessageActionTarget,
  TurnFooterRenderer,
} from '../history-api.ts';
import { icon } from '@mini-harness/ui-primitives/icons';
import { recordRow, required } from '@mini-harness/ui-primitives/primitives';
import { createStreamingMarkdown, renderMarkdown } from '@mini-harness/ui-primitives/markdown';
import { bindMarkdownNavigation, workspaceLinkIcon } from '@mini-harness/file-preview/browser/navigation';
import { attachmentView } from './attachment-view.ts';
import { renderReferences } from './file-references.ts';
import type { MessageContributions } from '../history-api.ts';
import { groupHistory, splitTurn, textOf } from './timeline.ts';
import { notificationLabel } from './notification.ts';

export function createMessageView(
  ctx: Context,
  signal: AbortSignal,
  viewport: HTMLElement,
  messages: HTMLElement,
  extensions: MessageContributions,
  current: () => { workspaceId?: string; sessionId?: string; leafId?: string | null },
  retryLast: () => void,
) {
  const resources = new Map<HTMLElement, AbortController>();
  signal.addEventListener(
    'abort',
    () => {
      for (const resource of resources.values()) resource.abort();
      resources.clear();
      resetPreview();
    },
    { once: true },
  );
  const footers = new WeakMap<HTMLElement, Map<TurnFooterRenderer, HTMLElement>>();
  const actionContext = new WeakMap<HTMLElement, Omit<MessageActionContext, 'signal'>>();
  const actionOwners = new WeakMap<HTMLButtonElement, MessageAction>();
  const nodes = new Map<string, { node: HTMLElement; source: unknown }>();
  const recordUpdates = new WeakMap<HTMLElement, (record: LiveRecord) => void>();
  const preview = document.createElement('div');
  preview.className = 'message assistant';
  const streamingMarkdown = createStreamingMarkdown(preview, workspaceLinkIcon);
  let previewId: symbol | undefined;
  let consumed = 0;
  let frame: number | undefined;
  bindMarkdownNavigation(messages, signal, {
    selector:
      '.assistant-turn > .message.assistant.markdown a[href], ' +
      '.execution-group > .ui-record-body > .message.assistant.markdown a[href]',
    open(path) {
      if (path.startsWith('/')) {
        ctx.harnessBrowser.report('Use a workspace-relative file link.');
        return;
      }
      const { workspaceId } = current();
      const preview = ctx.get('miniFilePreview');
      if (workspaceId && preview) preview.open({ kind: 'workspace', workspaceId, path }, 'sidebar');
      else ctx.harnessBrowser.report('Workspace file preview is unavailable.');
    },
    report(message) {
      ctx.harnessBrowser.report(message);
    },
  });
  let following = true;
  let followedOffset: number | undefined;

  const scrollToEnd = () => {
    if (following && viewport.clientHeight) {
      viewport.scrollTop = viewport.scrollHeight;
      followedOffset = viewport.scrollTop;
    }
  };
  viewport.addEventListener(
    'scroll',
    () => {
      // The scroll event for our own scroll can arrive after the content grows.
      if (following && viewport.scrollTop === followedOffset) return;
      if (viewport.clientHeight)
        following = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop < 8;
    },
    { signal },
  );
  const resize = new ResizeObserver(scrollToEnd);
  resize.observe(viewport);
  resize.observe(messages);
  signal.addEventListener('abort', () => resize.disconnect(), { once: true });
  function updateTimestamp(time: HTMLTimeElement, timestamp: number) {
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime()) || time.dateTime === date.toISOString()) return;
    time.dateTime = date.toISOString();
    time.textContent = date.toLocaleString(undefined, {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function messageActions(wrapper: HTMLElement, target: MessageActionTarget, timestamp: number) {
    const { sessionId, leafId } = current();
    if (sessionId) actionContext.set(wrapper, { sessionId, leafId, target });
    let group = wrapper.querySelector<HTMLElement>(':scope > .message-actions');
    if (!group) {
      group = document.createElement('div');
      group.className = 'message-actions';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', 'Message actions');
    }
    let time = group.querySelector('time');
    if (!time) {
      time = document.createElement('time');
      time.className = 'message-time';
      group.append(time);
    }
    updateTimestamp(time, timestamp);
    return group;
  }

  function renderMessageActions(wrapper: HTMLElement) {
    const group = wrapper.querySelector<HTMLElement>(':scope > .message-actions');
    const context = actionContext.get(wrapper);
    if (!group || !context) return;
    const available = new Map(
      [...group.querySelectorAll<HTMLButtonElement>('[data-message-action]')].map((button) => [
        button.dataset.messageAction,
        button,
      ]),
    );
    const at = { ...context, leafId: current().leafId };
    for (const extension of extensions.actionsForMessage()) {
      const existing = available.get(extension.id);
      if (existing && actionOwners.get(existing) !== extension) remove(existing);
      const button =
        existing && actionOwners.get(existing) === extension ? existing : document.createElement('button');
      const lifetime = resources.get(button) ?? new AbortController();
      try {
        if (!extension.visible({ ...at, signal: lifetime.signal })) {
          lifetime.abort();
          continue;
        }
      } catch (error) {
        lifetime.abort();
        console.error('Conversation extension failed', error);
        continue;
      }
      resources.set(button, lifetime);
      actionOwners.set(button, extension);
      available.delete(extension.id);
      button.type = 'button';
      button.className = 'message-action';
      button.dataset.messageAction = extension.id;
      if (button.title !== extension.successLabel && !button.disabled) {
        button.title = extension.label;
        button.setAttribute('aria-label', extension.label);
      }
      if (!button.parentElement) button.append(icon(extension.icon));
      button.onclick = () => {
        button.disabled = true;
        const signal = lifetime.signal;
        void Promise.resolve()
          .then(() => {
            signal.throwIfAborted();
            return extension.run({
              ...(actionContext.get(wrapper) ?? context),
              leafId: current().leafId,
              signal,
            });
          })
          .then(() => {
            if (!signal.aborted && extension.successLabel) {
              button.title = extension.successLabel;
              button.setAttribute('aria-label', extension.successLabel);
            }
          })
          .catch((error) => {
            if (signal.aborted) return;
            button.title = error instanceof Error ? error.message : String(error);
            button.setAttribute('aria-label', 'Action failed: ' + button.title);
          })
          .finally(() => {
            button.disabled = false;
          });
      };
      if (!button.parentElement) group.append(button);
    }
    for (const button of available.values()) remove(button);
  }

  function refreshActions() {
    for (const wrapper of messages.querySelectorAll<HTMLElement>('.message-row'))
      renderMessageActions(wrapper);
  }

  function renderUser(message: Extract<ViewMessage, { role: 'user' }>) {
    const origin = message.origin;
    const notification = notificationLabel(origin);
    const entry = document.createElement(notification ? 'details' : 'div');
    entry.className = notification ? 'async-message ui-record ui-disclosure' : 'message-row user';
    const text = textOf(message.content);
    const attachments = message.attachments;
    const bubble = document.createElement('article');
    bubble.className = notification ? 'async-message-body' : 'message user';
    if (notification) {
      const summary = document.createElement('summary');
      const sender = origin.senderSessionId;
      const title = sender ? ctx.get('harnessBrowser')?.session(sender)?.title : undefined;
      const label = document.createElement('span');
      label.className = 'ui-record-label';
      label.textContent = notification + (title ? ' · ' + title : '');
      summary.append(icon('chevron'), label);
      entry.append(summary);
    }
    const list = document.createElement('div');
    list.className = 'message-attachments';
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', 'Attachments');
    const { workspaceId, sessionId } = current();
    for (const [index, file] of attachments.entries()) {
      const { id, data, name, mimeType } = file;
      const resource = !workspaceId
        ? undefined
        : id && sessionId
          ? { kind: 'attachment' as const, workspaceId, sessionId, id, name, mimeType }
          : data && {
              kind: 'memory' as const,
              workspaceId,
              key: message.id + ':' + index,
              data,
              name,
              mimeType,
              signal,
            };
      list.append(attachmentView(ctx, file, resource || undefined));
    }
    if (list.childElementCount) bubble.append(list);
    if (text) {
      const body = document.createElement('div');
      if (notification) renderMarkdown(body, text);
      else {
        body.className = 'user-text';
        renderReferences(body, text, (path) => {
          if (workspaceId)
            ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId, path }, 'sidebar');
        });
      }
      bubble.append(body);
    }
    entry.append(bubble);
    if (!notification) {
      entry.append(
        messageActions(entry, { type: 'user-message', message, rawText: text }, message.timestamp),
      );
      renderMessageActions(entry);
    }
    return entry;
  }

  function remove(node: HTMLElement) {
    resources.get(node)?.abort();
    resources.delete(node);
    node.remove();
  }

  function reconcile(target: HTMLElement, nodes: HTMLElement[]) {
    const kept = new Set(nodes);
    for (const child of [...target.children]) if (!kept.has(child as HTMLElement)) child.remove();
    for (const [index, node] of nodes.entries())
      if (target.children[index] !== node) target.insertBefore(node, target.children[index] ?? null);
  }

  function terminalNode(run: RunTermination, retry: boolean) {
    const node = document.createElement('div');
    node.className = 'run-termination';
    node.dataset.state = run.state;
    const label = document.createElement('div');
    label.className = run.state === 'failed' ? 'message error' : 'hint';
    const seconds = (Date.parse(run.finishedAt ?? '') - Date.parse(run.createdAt)) / 1000;
    label.textContent =
      run.state === 'failed'
        ? 'Run failed' + (run.error ? ': ' + run.error : '')
        : run.state === 'interrupted' || run.error === 'Interrupted by a new message'
          ? 'Run interrupted'
          : 'Run cancelled' + (seconds >= 1 ? ' after ' + Math.round(seconds) + ' s' : '');
    node.append(label);
    if (retry) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'link-button';
      button.textContent = 'Retry';
      button.onclick = retryLast;
      node.append(button);
    }
    return node;
  }

  function resetPreview() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    previewId = undefined;
    consumed = 0;
    streamingMarkdown.reset();
  }

  function updatePartial() {
    const { partial, partialId } = ctx.miniRunProjection.get();
    if (Boolean(partial) !== messages.contains(preview)) return false;
    if (previewId !== partialId) {
      resetPreview();
      previewId = partialId;
    }
    if (frame === undefined && consumed < partial.length) {
      frame = requestAnimationFrame(() => {
        frame = undefined;
        const { partial } = ctx.miniRunProjection.get();
        streamingMarkdown.append(partial.slice(consumed));
        consumed = partial.length;
        scrollToEnd();
      });
    }
    return true;
  }

  function reset() {
    resetPreview();
    for (const node of resources.keys()) remove(node);
    messages.replaceChildren();
    nodes.clear();
    follow();
  }

  function follow() {
    following = true;
    scrollToEnd();
  }

  function render() {
    const { history, run, partial, records } = ctx.miniRunProjection.get();
    if (!history) {
      reset();
      return;
    }
    const pending = new Set(nodes.keys());
    function retain<T extends HTMLElement>(key: string, source: unknown, render: (prior?: T) => T) {
      pending.delete(key);
      const prior = nodes.get(key);
      if (prior && prior.source === source) return prior.node as T;
      const node = render(prior?.node as T | undefined);
      nodes.set(key, { node, source });
      return node;
    }

    function record(entry: LiveRecord) {
      const render = extensions.recordRenderer(entry.plugin, entry.kind);
      const node = retain('record:' + entry.id, render, (previous) => {
        if (previous) remove(previous);
        const lifetime = new AbortController();
        const node = document.createElement('div');
        node.className = 'conversation-record';
        node.dataset.conversationRecord = entry.id;
        resources.set(node, lifetime);
        const shown = extensions.renderRecord(render, entry, {
          sessionId: current().sessionId!,
          signal: lifetime.signal,
        });
        if (shown) {
          node.append(shown.node);
          recordUpdates.set(node, shown.update);
        } else {
          const label = document.createElement('p');
          label.className = 'hint';
          label.textContent = entry.title;
          node.append(label);
          recordUpdates.set(node, (next) => {
            label.textContent = next.title;
          });
        }
        return node;
      });
      recordUpdates.get(node)!(entry);
      return node;
    }

    function disclosure(key: string, className: string, title: string, children: HTMLElement[]) {
      const group = retain(key, undefined, () => {
        const node = recordRow(document.createElement('span'), document.createElement('div'));
        node.classList.add(className);
        return node;
      });
      const label = required(group.querySelector('.ui-record-label'));
      if (label.textContent !== title) label.textContent = title;
      reconcile(required(group.querySelector<HTMLElement>('.ui-record-body')), children);
      return group;
    }

    function renderPart(
      part: Extract<ReturnType<typeof groupHistory>[number], { type: 'turn' }>['parts'][number],
    ) {
      switch (part.type) {
        case 'process': {
          const count = part.records.length;
          const label = count === 1 ? '1 process step' : count + ' process steps';
          return disclosure('process:' + part.id, 'process-group', label, part.records.map(record));
        }
        case 'partial':
          return preview;
        case 'text':
          return retain('text:' + part.id, part.text, (previous) => {
            const node = previous ?? document.createElement('div');
            node.className = 'message assistant';
            renderMarkdown(node, part.text, workspaceLinkIcon);
            return node;
          });
      }
    }

    const desired = groupHistory(history.timeline, run?.id, Boolean(partial), records).map((row) => {
      switch (row.type) {
        case 'record':
          return record(row);
        case 'termination': {
          const retry = run?.id === row.id && run.state === 'failed';
          return retain('run:' + row.id, retry, () => terminalNode(row, retry));
        }
        case 'message':
          return retain('user:' + row.id, undefined, () => renderUser(row));
        case 'turn': {
          const wrapper = retain('turn:' + row.id, undefined, () => {
            const node = document.createElement('div');
            node.className = 'message-row assistant assistant-turn';
            return node;
          });
          const { execution, reply } = splitTurn(row.parts);
          const children: HTMLElement[] = [];
          if (execution.length) {
            const count = execution.reduce(
              (total, part) => total + (part.type === 'process' ? part.records.length : 0),
              0,
            );
            const steps = count === 1 ? '1 step' : count + ' steps';
            const timing = run?.id === row.runId ? run : undefined;
            const label = timing?.finishedAt
              ? 'Worked for ' +
                Math.max(
                  0,
                  Math.floor((Date.parse(timing.finishedAt) - Date.parse(timing.createdAt)) / 1000),
                ) +
                ' s · ' +
                steps
              : steps;
            children.push(
              disclosure('execution:' + row.id, 'execution-group', label, execution.map(renderPart)),
            );
          }
          children.push(...reply.map(renderPart));
          if (row.target) {
            children.push(messageActions(wrapper, row.target, row.target.messages.at(-1)!.timestamp));
            const { sessionId } = current();
            if (sessionId) {
              let rendered = footers.get(wrapper);
              if (!rendered) footers.set(wrapper, (rendered = new Map()));
              for (const render of extensions.turnFooters()) {
                let node = rendered.get(render);
                if (!node) {
                  const lifetime = new AbortController();
                  const context = { sessionId, messageId: row.target.id, signal: lifetime.signal };
                  try {
                    node = render(context);
                    rendered.set(render, node);
                    resources.set(node, lifetime);
                  } catch (error) {
                    lifetime.abort();
                    console.error('Conversation extension failed', error);
                    continue;
                  }
                }
                children.push(node);
              }
              for (const [render, node] of rendered) if (!children.includes(node)) rendered.delete(render);
            }
          }
          reconcile(wrapper, children);
          return wrapper;
        }
      }
    });

    for (const key of pending) nodes.delete(key);
    reconcile(messages, desired);
    updatePartial();
    for (const node of resources.keys()) if (!messages.contains(node)) remove(node);
    refreshActions();
    scrollToEnd();
  }

  return {
    render,
    follow,
    updatePartial,
  };
}
