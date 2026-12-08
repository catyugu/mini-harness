import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { toolCard, toolRecordOwner, type ToolView } from '@mini-harness/conversation/browser/tool-record';
import type { Context } from 'mini-harness/cordis';
import type { Work, WorkOutput } from '../shared/work.ts';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import { Button, Icon, usePopover, type FloatingOptions } from '@mini-harness/ui-components';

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
  return task.state.charAt(0).toUpperCase() + task.state.slice(1);
}

function toolView(work: Work): ToolView {
  return {
    name: work.tool,
    arguments: work.arguments,
    state: work.result?.toolState ?? 'running',
    ...(work.result?.details === undefined ? {} : { details: work.result.details }),
  };
}

function duration(task: Work, now: number) {
  const seconds = Math.max(
    0,
    Math.floor(
      ((task.finishedAt ? Date.parse(task.finishedAt) : now) - Date.parse(task.startedAt ?? task.createdAt)) /
        1000,
    ),
  );
  if (seconds >= 3600) return Math.floor(seconds / 3600) + ' h ' + (Math.floor(seconds / 60) % 60) + ' min';
  if (seconds >= 60) return Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s';
  return seconds + ' s';
}

const placement: FloatingOptions = {};

function setup(ctx: Context) {
  const selection = ctx.miniSelection;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const signal = ctx.fiber.signal;
  const events = new EventTarget();
  const path = (id: string) => '/sessions/' + encodeURIComponent(id) + '/background';
  type Snapshot = { active: string | undefined; tasks: readonly Work[]; notice: string; request?: { id: string } };
  let snapshot: Snapshot = { active: undefined, tasks: [], notice: '' };
  let refreshRequest: AbortController | undefined;
  const read = () => snapshot;
  const publish = (next: Snapshot) => {
    snapshot = next;
    events.dispatchEvent(new Event('change'));
  };
  const subscribe = (listener: () => void) => {
    events.addEventListener('change', listener);
    return () => events.removeEventListener('change', listener);
  };
  function useLabels(task: Work) {
    const labels = useSyncExternalStore(ctx.miniMessages.subscribe, ctx.miniMessages.toolLabels);
    const label = (field: 'input' | 'summary' | 'diagnostics') => labels.get(field + ':' + task.tool)?.(toolView(task));
    return { title: label('input') || task.name, status: label('summary') || status(task), diagnostics: label('diagnostics'), input: label('input') };
  }

  async function refresh() {
    const active = selection.activeConversation;
    refreshRequest?.abort();
    if (active !== snapshot.active) publish({ active, tasks: [], notice: '' });
    if (!active) return;
    refreshRequest = new AbortController();
    const request = AbortSignal.any([signal, selection.signal, refreshRequest.signal]);
    try {
      const tasks = await browserRequest<Work[]>(ctx, path(active), { signal: request });
      if (!request.aborted) publish({ ...snapshot, tasks, notice: '' });
    } catch (error) {
      if (!request.aborted) publish({ ...snapshot, notice: String(error) });
    }
  }
  ctx.miniProjections.register('background', {
    sync(_revision, reconnect, id) {
      if (!id || reconnect || id === snapshot.active) return refresh();
    },
  });
  ctx.on('selection/changed', () => {
    if (selection.activeConversation !== snapshot.active) void refresh();
  });

  function Output({ task, sessionId, signal }: { task: Work; sessionId: string; signal: AbortSignal }) {
    const [content, setContent] = useState({ output: '', truncated: false, error: '' });
    const fetchTo = useRef<(cursor: number) => void>(null);
    const output = useRef<HTMLPreElement>(null);
    const following = useRef(true);
    useEffect(() => {
      const controller = new AbortController();
      const own = AbortSignal.any([controller.signal, signal]);
      let cursor = 0;
      let wanted = 0;
      let active = false;
      async function load(next: number) {
        wanted = next;
        if (active || own.aborted || cursor >= wanted) return;
        active = true;
        try {
          while (cursor < wanted) {
            const data = await browserRequest<WorkOutput>(
              ctx,
              path(sessionId) + '/' + encodeURIComponent(task.id) + '/output?after=' + cursor,
              { signal: own },
            );
            if (own.aborted || data.cursor <= cursor) break;
            cursor = data.cursor;
            setContent((previous) => {
              const joined = (data.truncated ? '' : previous.output) + data.chunks.map(({ text }) => text).join('');
              return { output: joined.slice(-1024 * 1024), truncated: previous.truncated || data.truncated || joined.length > 1024 * 1024, error: '' };
            });
          }
        } catch (error) {
          if (!own.aborted) setContent((previous) => ({ ...previous, error: String(error) }));
        } finally {
          active = false;
        }
      }
      fetchTo.current = (next) => void load(next);
      return () => {
        controller.abort();
        fetchTo.current = null;
      };
    }, [task.id, sessionId, signal]);
    useEffect(() => fetchTo.current?.(task.outputCursor), [task.outputCursor]);
    const { input, diagnostics } = useLabels(task);
    const command = input ?? JSON.stringify(task.arguments, null, 2);
    const fallback =
      task.result?.content.join('\n') ||
      task.progress?.content?.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    const text = content.output || fallback || (live(task) ? 'Waiting for output…' : 'No output');
    const warning = [
      content.truncated ? 'Earlier output was truncated' : '',
      diagnostics,
      content.error || task.error,
    ]
      .filter(Boolean)
      .join(' · ');
    useLayoutEffect(() => {
      if (following.current && output.current) output.current.scrollTop = output.current.scrollHeight;
    }, [text]);
    return (
      <div className="task-detail code-block">
        <div className="task-input" hidden={!command}>
          <pre>{command}</pre>
          <Button
            variant="quiet"
            aria-label="Copy input"
            title="Copy input"
            onClick={() => void navigator.clipboard.writeText(command).catch(report)}
          >
            Copy
          </Button>
        </div>
        <div className="task-output-heading">
          <span>Output</span>
          <Button
            variant="quiet"
            aria-label="Copy output"
            title="Copy output"
            onClick={() => void navigator.clipboard.writeText(text).catch(report)}
          >
            Copy
          </Button>
        </div>
        <p className="task-notice" role="status">
          {warning}
        </p>
        <pre
          className="task-output"
          aria-label="Task output"
          ref={output}
          onScroll={({ currentTarget }) => {
            following.current =
              currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 16;
          }}
        >
          {text}
        </pre>
      </div>
    );
  }

  function TaskRow({
    task,
    sessionId,
    signal,
    now,
    expanded,
    toggle,
  }: {
    task: Work;
    sessionId: string;
    signal: AbortSignal;
    now: number;
    expanded: boolean;
    toggle(): void;
  }) {
    const [cancelling, setCancelling] = useState(false);
    const { title, status: summary } = useLabels(task);
    const name = title + ' · ' + summary;
    const tone =
      task.cancellationRequested && live(task)
        ? 'warning'
        : task.state === 'completed' && failedTool(task)
          ? 'danger'
          : statusTone[task.state];
    return (
      <div className="task-item">
        <div className="task-line ui-list-row">
          <button
            type="button"
            className="task-row ui-row ui-fill"
            title={name}
            aria-label={name}
            aria-expanded={expanded}
            onClick={toggle}
          >
            <span className="task-dot ui-status-dot" aria-hidden="true" data-tone={tone} />
            <span className="task-kind ui-meta" hidden={task.name === title}>
              {task.name}
            </span>
            <span className="task-label ui-fill ui-truncate">{title}</span>
            <span className="task-state ui-meta">{summary}</span>
            <time>{duration(task, now)}</time>
            <span className={expanded ? 'task-chevron-open' : undefined}>
              <Icon name="chevron" />
            </span>
          </button>
          <Button
            variant="quiet"
            className="task-cancel"
            title="Cancel task"
            aria-label={'Cancel ' + title}
            hidden={!live(task)}
            disabled={cancelling || task.cancellationRequested}
            onClick={async () => {
              if (signal.aborted || !live(task) || task.cancellationRequested || cancelling) return;
              setCancelling(true);
              try {
                await browserRequest(ctx, path(sessionId) + '/' + encodeURIComponent(task.id), {
                  method: 'DELETE',
                });
              } catch (error) {
                if (!signal.aborted) report(error);
              } finally {
                if (!signal.aborted) setCancelling(false);
              }
            }}
          >
            <Icon name="stop" />
          </Button>
        </div>
        {expanded && <Output task={task} sessionId={sessionId} signal={signal} />}
      </div>
    );
  }

  function TasksButton({ signal, data }: { signal: AbortSignal; data: Snapshot }) {
      const { active, tasks, notice, request } = data;
      const { trigger, panel, show, hide } = usePopover(signal, placement);
      const [expanded, setExpanded] = useState<string>();
      const [finishedOpen, setFinishedOpen] = useState<boolean>();
      const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
      const [open, setOpen] = useState(false);
      const [now, setNow] = useState(Date.now);
      useLayoutEffect(() => {
        if (!request) return;
        setDismissed((previous) => new Set([...previous].filter((id) => id !== request.id)));
        if (tasks.some((task) => task.id === request.id && !live(task))) setFinishedOpen(true);
        setExpanded(request.id);
        show();
      }, [request]);
      useEffect(() => {
        if (!open) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
      }, [open]);
      const pending = tasks.filter(live);
      const settled = tasks.filter((task) => !live(task) && !dismissed.has(task.id));
      const finished = finishedOpen ?? !pending.length;
      const total = pending.length + settled.length;
      const hidden = !active || (!total && !notice);
      useLayoutEffect(() => {
        if (hidden) hide();
      }, [hidden]);
      const rows = (items: readonly Work[]) =>
        active &&
        items.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            sessionId={active}
            signal={signal}
            now={now}
            expanded={task.id === expanded}
            toggle={() => setExpanded(task.id === expanded ? undefined : task.id)}
          />
        ));
      return (
        <div className="background-tasks" hidden={hidden}>
          <button
            ref={trigger}
            type="button"
            className="link-button ui-disclosure-trigger"
            aria-label="Tasks"
            aria-expanded={false}
            aria-controls="backgroundTasks"
            popoverTarget="backgroundTasks"
            title={pending.length + ' running · ' + settled.length + ' finished'}
            data-tone={pending.length ? 'info' : 'neutral'}
          >
            <span className="task-count">
              {total} {total === 1 ? 'task' : 'tasks'}
            </span>
            <Icon name="chevron" />
          </button>
          <div
            ref={panel}
            id="backgroundTasks"
            className="background-task-list ui-popover"
            popover="auto"
            role="region"
            aria-label="Tasks"
            onToggle={({ currentTarget }) => {
              const visible = currentTarget.matches(':popover-open');
              setOpen(visible);
              if (visible) {
                setNow(Date.now());
                void refresh();
              } else setExpanded(undefined);
            }}
          >
            <p className="task-notice" role="status">
              {notice}
            </p>
            <section className="task-group" hidden={!pending.length}>
              <h3>
                Running <span>{pending.length}</span>
              </h3>
              <div className="task-rows">{rows(pending)}</div>
            </section>
            <section className="task-group" hidden={!settled.length}>
              <div className="task-group-header">
                <button
                  type="button"
                  className="task-group-toggle"
                  aria-expanded={finished}
                  onClick={() => {
                    setFinishedOpen(!finished);
                    if (finished && settled.some(({ id }) => id === expanded)) setExpanded(undefined);
                  }}
                >
                  <Icon name="chevron" />
                  <span>Finished {settled.length}</span>
                </button>
                <button
                  type="button"
                  className="task-clear"
                  title="Hide finished jobs from this panel without deleting their history"
                  onClick={() => {
                    setDismissed(new Set([...dismissed, ...settled.map(({ id }) => id)]));
                    setFinishedOpen(undefined);
                    if (settled.some(({ id }) => id === expanded)) setExpanded(undefined);
                  }}
                >
                  Clear
                </button>
              </div>
              <div className="task-rows" hidden={!finished}>
                {finished && rows(settled)}
              </div>
            </section>
          </div>
        </div>
      );
  }
  ctx.miniSlots.register('header.actions', ({ signal }) => {
    const data = useSyncExternalStore(subscribe, read);
    return <TasksButton key={data.active} data={data} signal={signal} />;
  }, { key: 'tasks' });

  function Receipt({ taskId, signal }: { taskId: string; signal: AbortSignal }) {
    const { tasks } = useSyncExternalStore(subscribe, read);
    const task = tasks.find(({ id }) => id === taskId);
    return task ? <TaskReceipt task={task} signal={signal} /> : <span>Accepted</span>;
  }
  function TaskReceipt({ task, signal }: { task: Work; signal: AbortSignal }) {
    const { title, status } = useLabels(task);
    return (
      <div className="task-receipt">
        <span>{title + ' · ' + status}</span>
        <Button
          variant="quiet"
          onClick={() => {
            if (!signal.aborted) publish({ ...snapshot, request: { id: task.id } });
          }}
        >
          View task
        </Button>
      </div>
    );
  }

  ctx.miniMessages.registerRecord(
    toolRecordOwner,
    'start_background',
    toolCard({
      output: ({ details }, { signal }) =>
        typeof details?.workId === 'string' ? <Receipt taskId={details.workId} signal={signal} /> : undefined,
      status: ({ details }) => (details?.state === 'accepted' ? 'Accepted' : undefined),
    }),
  );
  void refresh();
}

export default {
  inject: ['miniSelection', 'miniSlots', 'miniProjections', 'miniMessages'],
  apply: setup,
};
