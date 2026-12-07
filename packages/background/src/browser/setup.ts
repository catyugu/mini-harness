import { toolCard, toolRecordOwner, type ToolView } from '@mini-harness/conversation/browser/tool-record';
import type { Context } from 'mini-harness/cordis';
import type { Work, WorkOutput } from '../shared/work.ts';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import { icon } from '@mini-harness/ui-primitives/icons';
import { bindPopover, button, fromMarkup, required } from '@mini-harness/ui-primitives/primitives';

const statusTone = {
  queued: 'info',
  running: 'info',
  waiting: 'warning',
  completed: 'success',
  failed: 'danger',
  cancelled: 'warning',
  interrupted: 'danger',
};
const live = ({ state }: Work) => ['queued', 'running', 'waiting'].includes(state);
const failedTool = ({ result }: Work) =>
  result && ['error', 'skipped', 'denied', 'cancelled'].includes(result.toolState);

function status(task: Work) {
  if (task.cancellationRequested && live(task)) return 'Cancelling';
  if (task.state === 'completed' && failedTool(task)) return 'Failed';
  return task.state[0].toUpperCase() + task.state.slice(1);
}

function toolView(work: Work): ToolView {
  return {
    name: work.tool,
    arguments: work.arguments,
    state: work.result?.toolState ?? 'running',
    details: work.result?.details,
  };
}

function duration(task: Work) {
  const seconds = Math.max(
    0,
    Math.floor(
      (Date.parse(task.finishedAt ?? new Date().toISOString()) -
        Date.parse(task.startedAt ?? task.createdAt)) /
        1000,
    ),
  );
  if (seconds >= 3600) return Math.floor(seconds / 3600) + ' h ' + (Math.floor(seconds / 60) % 60) + ' min';
  if (seconds >= 60) return Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s';
  return seconds + ' s';
}

function reconcile(parent: HTMLElement, children: HTMLElement[]) {
  for (const [index, child] of children.entries()) {
    const current = parent.children.item(index);
    if (current !== child) parent.insertBefore(child, current);
  }
  while (parent.children.length > children.length) parent.lastElementChild!.remove();
}

function setup(ctx: Context) {
  const selection = ctx.miniSelection;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const signal = ctx.fiber.signal;
  const events = new EventTarget();
  const container = fromMarkup(`<div class="background-tasks" hidden>
    <button type="button" class="link-button ui-disclosure-trigger" aria-label="Tasks" aria-expanded="false" aria-controls="backgroundTasks" popovertarget="backgroundTasks"><span class="task-count"></span></button>
    <div id="backgroundTasks" class="background-task-list ui-popover" popover="auto" role="region" aria-label="Tasks">
      <p class="task-notice" role="status"></p>
      <section class="task-group" hidden><h3>Running <span></span></h3><div class="task-rows"></div></section>
      <section class="task-group" hidden><div class="task-group-header">
        <button type="button" class="task-group-toggle" aria-expanded="false"><span></span></button>
        <button type="button" class="task-clear">Clear</button>
      </div><div class="task-rows"></div></section>
    </div>
  </div>`);
  const toggle = required(container.querySelector<HTMLButtonElement>('button'));
  const count = required(toggle.querySelector('span'));
  toggle.append(icon('chevron'));
  const panel = required(container.querySelector<HTMLElement>('#backgroundTasks'));
  const notice = required(panel.querySelector<HTMLElement>('.task-notice'));
  const [running, finished] = [...panel.querySelectorAll<HTMLElement>('.task-group')];
  const runningRows = required(running.querySelector<HTMLElement>('.task-rows'));
  const finishedRows = required(finished.querySelector<HTMLElement>('.task-rows'));
  const finishedToggle = required(finished.querySelector<HTMLButtonElement>('.task-group-toggle'));
  const finishedCount = required(finishedToggle.querySelector('span'));
  finishedToggle.prepend(icon('chevron'));
  const clear = required(finished.querySelector<HTMLButtonElement>('.task-clear'));
  clear.title = 'Hide finished jobs from this panel without deleting their history';
  let tasks: Work[] = [];
  let active: string | undefined;
  let revision = 0;
  let finishedOpen: boolean | undefined;
  const dismissed = new Set<string>();
  const rows = new Map<string, ReturnType<typeof createRow>>();
  const path = (id: string) => '/sessions/' + encodeURIComponent(id) + '/background';
  const open = () => panel.matches(':popover-open');
  let expanded: ReturnType<typeof createOutput> | undefined;

  function toolLabel(task: Work, field: 'input' | 'summary' | 'diagnostics') {
    if (!active) return;
    const renderer = ctx.miniMessages.recordRenderer(toolRecordOwner, field + ':' + task.tool);
    if (!renderer) return;
    const data = toolView(task);
    const lifetime = new AbortController();
    const label = ctx.miniMessages.renderRecord(
      renderer,
      {
        type: 'record',
        id: task.id,
        plugin: toolRecordOwner,
        instanceId: toolRecordOwner,
        kind: task.tool,
        title: task.name,
        content: data,
      },
      { sessionId: active, signal: lifetime.signal },
    )?.node.textContent;
    lifetime.abort();
    return label;
  }

  function label(task: Work) {
    return toolLabel(task, 'input') || task.name;
  }

  function statusLabel(task: Work) {
    return toolLabel(task, 'summary') || status(task);
  }

  function closeOutput() {
    expanded?.lifetime.abort();
    expanded?.node.remove();
    expanded = undefined;
  }

  function createOutput(task: Work, sessionId: string) {
    const lifetime = new AbortController();
    const node = fromMarkup(`<div class="task-detail code-block">
      <div class="task-input"><pre></pre></div>
      <div class="task-output-heading"><span>Output</span></div>
      <p class="task-notice" role="status"></p>
      <pre class="task-output" aria-label="Task output"></pre>
    </div>`);
    const command = required(node.querySelector<HTMLElement>('.task-input'));
    const commandText = toolLabel(task, 'input') ?? JSON.stringify(task.arguments, null, 2);
    command.hidden = !commandText;
    required(command.querySelector('pre')).textContent = commandText;
    const copy = (text: () => string, title: string) => {
      const action = button('Copy', 'quiet');
      action.setAttribute('aria-label', title);
      action.title = title;
      action.onclick = () => void navigator.clipboard.writeText(text()).catch(report);
      return action;
    };
    command.append(copy(() => commandText, 'Copy input'));
    const output = required(node.querySelector<HTMLElement>('.task-output'));
    const warning = required(node.querySelector<HTMLElement>('.task-notice'));
    required(node.querySelector('.task-output-heading')).append(
      copy(() => output.textContent ?? '', 'Copy output'),
    );
    let cursor = 0;
    let fetching = false;
    let text = '';
    let truncated = false;
    let latest = task;
    function show(failure?: string) {
      const next = latest;
      const following = output.scrollHeight - output.scrollTop - output.clientHeight < 16;
      const fallback =
        next.result?.content.join('\n') ||
        next.progress?.content?.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
      const shown = text || fallback || (live(next) ? 'Waiting for output…' : 'No output');
      if (output.textContent !== shown) {
        output.textContent = shown;
        if (following) output.scrollTop = output.scrollHeight;
      }
      const diagnostics = toolLabel(next, 'diagnostics');
      warning.textContent = [
        truncated ? 'Earlier output was truncated' : '',
        diagnostics,
        failure || next.error || '',
      ]
        .filter(Boolean)
        .join(' · ');
    }
    async function update(next: Work) {
      latest = next;
      show();
      if (fetching || lifetime.signal.aborted || latest.outputCursor <= cursor) return;
      fetching = true;
      try {
        while (latest.outputCursor > cursor) {
          const data = await browserRequest<WorkOutput>(
            ctx,
            path(sessionId) + '/' + encodeURIComponent(task.id) + '/output?after=' + cursor,
            { signal: lifetime.signal },
          );
          if (lifetime.signal.aborted || data.cursor <= cursor) break;
          const joined = (data.truncated ? '' : text) + data.chunks.map(({ text }) => text).join('');
          truncated ||= data.truncated || joined.length > 1024 * 1024;
          text = joined.slice(-1024 * 1024);
          cursor = data.cursor;
          show();
        }
      } catch (error) {
        if (!lifetime.signal.aborted) show(String(error));
      } finally {
        fetching = false;
      }
    }
    return { id: task.id, node, lifetime, update };
  }

  function showOutput(task: Work) {
    if (!active) return;
    const wasOpen = expanded?.id === task.id;
    closeOutput();
    if (!wasOpen) expanded = createOutput(task, active);
    render();
  }

  function createRow(task: Work) {
    const node = fromMarkup(`<div class="task-item">
      <div class="task-line ui-list-row">
        <button type="button" class="task-row ui-row ui-fill">
          <span class="task-dot ui-status-dot" aria-hidden="true"></span><span class="task-kind ui-meta"></span>
          <span class="task-label ui-fill ui-truncate"></span><span class="task-state ui-meta"></span><time></time>
        </button>
      </div>
    </div>`);
    const line = required(node.querySelector('.task-line'));
    const row = required(node.querySelector<HTMLButtonElement>('.task-row'));
    const dot = required(row.querySelector<HTMLElement>('.task-dot'));
    const kind = required(row.querySelector<HTMLElement>('.task-kind'));
    const name = required(row.querySelector<HTMLElement>('.task-label'));
    const state = required(row.querySelector<HTMLElement>('.task-state'));
    const time = required(row.querySelector('time'));
    const chevron = icon('chevron');
    row.append(chevron);
    const cancel = button('', 'quiet');
    cancel.classList.add('task-cancel');
    cancel.title = 'Cancel task';
    cancel.append(icon('stop'));
    line.append(cancel);
    let current = task;
    row.onclick = () => showOutput(current);
    cancel.onclick = async () => {
      if (!active || !live(current) || current.cancellationRequested) return;
      cancel.disabled = true;
      try {
        await browserRequest(ctx, path(active) + '/' + encodeURIComponent(task.id), { method: 'DELETE' });
      } catch (error) {
        report(error instanceof Error ? error : new Error(String(error)));
      } finally {
        cancel.disabled = current.cancellationRequested || !live(current);
      }
    };
    function tick() {
      time.textContent = duration(current);
    }
    function update(next: Work) {
      current = next;
      const title = label(next);
      name.textContent = title;
      kind.textContent = next.name === title ? '' : next.name;
      kind.hidden = !kind.textContent;
      state.textContent = statusLabel(next);
      dot.dataset.tone =
        next.cancellationRequested && live(next)
          ? 'warning'
          : next.state === 'completed' && failedTool(next)
            ? 'danger'
            : statusTone[next.state];
      row.title = title + ' · ' + state.textContent;
      row.setAttribute('aria-label', title + ' · ' + state.textContent);
      row.setAttribute('aria-expanded', String(expanded?.id === next.id));
      chevron.classList.toggle('task-chevron-open', expanded?.id === next.id);
      cancel.hidden = !live(next);
      cancel.disabled = next.cancellationRequested;
      cancel.setAttribute('aria-label', 'Cancel ' + title);
      tick();
      if (expanded?.id === next.id) {
        if (expanded.node.parentElement !== node) node.append(expanded.node);
        void expanded.update(next);
      }
    }
    return { node, update, tick };
  }

  function render() {
    const pending = tasks.filter(live);
    const settled = tasks.filter((task) => !live(task) && !dismissed.has(task.id));
    const finishedExpanded = finishedOpen ?? pending.length === 0;
    const displayed = new Set<string>();
    const mount = (parent: HTMLElement, list: Work[]) => {
      const nodes = list.map((task) => {
        displayed.add(task.id);
        let row = rows.get(task.id);
        if (!row) {
          row = createRow(task);
          rows.set(task.id, row);
        }
        row.update(task);
        return row.node;
      });
      reconcile(parent, nodes);
    };
    mount(runningRows, pending);
    mount(finishedRows, finishedExpanded ? settled : []);
    if (expanded && !displayed.has(expanded.id)) closeOutput();
    for (const id of rows.keys()) if (!displayed.has(id)) rows.delete(id);
    running.hidden = !pending.length;
    finished.hidden = !settled.length;
    finishedRows.hidden = !finishedExpanded;
    required(running.querySelector('h3 span')).textContent = String(pending.length);
    finishedCount.textContent = 'Finished ' + settled.length;
    finishedToggle.setAttribute('aria-expanded', String(finishedExpanded));
    const total = pending.length + settled.length;
    count.textContent = total + (total === 1 ? ' task' : ' tasks');
    toggle.dataset.tone = pending.length ? 'info' : 'neutral';
    toggle.title = pending.length + ' running · ' + settled.length + ' finished';
    container.hidden = !active || (!total && !notice.textContent);
    if (container.hidden && open()) panel.hidePopover();
  }
  finishedToggle.onclick = () => {
    finishedOpen = finishedToggle.getAttribute('aria-expanded') !== 'true';
    render();
  };
  clear.onclick = () => {
    for (const task of tasks) if (!live(task)) dismissed.add(task.id);
    finishedOpen = undefined;
    render();
  };

  async function refresh() {
    const id = selection.activeConversation;
    const request = ++revision;
    if (id !== active) {
      if (open()) panel.hidePopover();
      closeOutput();
      active = id;
      tasks = [];
      dismissed.clear();
      finishedOpen = undefined;
      notice.textContent = '';
      render();
    }
    if (!id) return;
    try {
      const result = await browserRequest<Work[]>(ctx, path(id), { signal });
      if (signal.aborted || request !== revision) return;
      tasks = result;
      notice.textContent = '';
      render();
      events.dispatchEvent(new Event('change'));
    } catch (error) {
      if (signal.aborted || request !== revision) return;
      notice.textContent = String(error);
      render();
    }
  }

  ctx.effect(() => ctx.miniSlots.register('header.actions', container));
  ctx.effect(() =>
    ctx.miniProjections.register('background', {
      sync(_revision, reconnect, id) {
        if (!id || reconnect || id === active) return refresh();
      },
    }),
  );
  selection.subscribe(() => {
    if (selection.activeConversation !== active) void refresh();
  }, signal);
  ctx.miniMessages.subscribe(() => {
    closeOutput();
    render();
    events.dispatchEvent(new Event('change'));
  }, signal);
  signal.addEventListener('abort', closeOutput, { once: true });
  const show = bindPopover(toggle, panel, signal);
  panel.addEventListener(
    'toggle',
    () => {
      if (open()) void refresh();
      else {
        closeOutput();
        render();
      }
    },
    { signal },
  );
  const interval = setInterval(() => {
    if (open()) for (const row of rows.values()) row.tick();
  }, 1000);
  ctx.effect(() => () => clearInterval(interval));
  const receipt = ({ details }: { details?: Record<string, unknown> }, signal: AbortSignal) => {
    const taskId = details?.workId;
    if (typeof taskId !== 'string') return;
    const node = document.createElement('div');
    node.className = 'task-receipt';
    const text = document.createElement('span');
    node.append(text);
    const view = button('View task', 'quiet');
    view.onclick = () => {
      const task = tasks.find(({ id }) => id === taskId);
      if (!task) return;
      dismissed.delete(taskId);
      if (!live(task)) finishedOpen = true;
      render();
      if (!open()) show();
      if (expanded?.id !== taskId) showOutput(task);
    };
    node.append(view);
    const update = () => {
      const task = tasks.find(({ id }) => id === taskId);
      text.textContent = task ? label(task) + ' · ' + statusLabel(task) : 'Accepted';
    };
    events.addEventListener('change', update, { signal });
    update();
    return node;
  };
  ctx.effect(() =>
    ctx.miniMessages.registerRecord(
      toolRecordOwner,
      'start_background',
      toolCard({
        output: receipt,
        status: ({ details }) => {
          if (details?.state !== 'accepted') return;
          const node = document.createElement('span');
          node.textContent = 'Accepted';
          return node;
        },
      }),
    ),
  );
  void refresh();
}

export default {
  inject: ['miniSelection', 'miniSlots', 'miniProjections', 'miniMessages'],
  apply: setup,
};
