import './style.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ToolView, ToolLabel } from '@mini-harness/client-conversation/browser/tool-presentation';
import { toolRecordOwner } from '@mini-harness/conversation/tool-record';
import type { SlotViewProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';
import type { Context } from 'mini-harness/cordis';
import type { Work } from '@mini-harness/background/work';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { backgroundEndpoints } from '@mini-harness/background/endpoints';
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

function status(task: Work, t: TranslateNS<'background'>) {
  if (task.cancellationRequested && live(task)) return t('cancelling');
  if (task.state === 'completed' && failedTool(task)) return t('failed');
  return t(task.state);
}

function toolView(work: Work): ToolView {
  return {
    name: work.tool,
    arguments: work.arguments,
    state: work.result?.toolState ?? 'running',
    ...(work.result?.details === undefined ? {} : { details: work.result.details }),
  };
}

function duration(task: Work, now: number, t: TranslateNS<'background'>) {
  const seconds = Math.max(
    0,
    Math.floor(
      ((task.finishedAt ? Date.parse(task.finishedAt) : now) - Date.parse(task.startedAt ?? task.createdAt)) /
        1000,
    ),
  );
  if (seconds >= 3600)
    return t('hoursMinutes', { hours: Math.floor(seconds / 3600), minutes: Math.floor(seconds / 60) % 60 });
  if (seconds >= 60) return t('minutesSeconds', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
  return t('seconds', { seconds });
}

const placement: FloatingOptions = {};

function toolLabel(
  labels: ReadonlyMap<string, ToolLabel>,
  task: Work,
  field: 'input' | 'summary' | 'diagnostics',
) {
  return labels.get(field + ':' + task.tool)?.(toolView(task));
}
const label = (labels: ReadonlyMap<string, ToolLabel>, task: Work) =>
  toolLabel(labels, task, 'input') || task.name;
const statusLabel = (labels: ReadonlyMap<string, ToolLabel>, task: Work, t: TranslateNS<'background'>) =>
  toolLabel(labels, task, 'summary') || status(task, t);

function setup(ctx: Context) {
  ctx.locale.register('background', { en, zh });
  const t = ctx.locale.bind('background');
  const { miniSlots: slots, miniToolPresentation: presentation } = ctx;
  const selection = ctx.miniSelection;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const signal = ctx.fiber.signal;
  const events = new EventTarget();
  type Snapshot = {
    active: string | undefined;
    tasks: readonly Work[];
    notice: unknown;
    request?: { id: string };
  };
  let snapshot: Snapshot = { active: undefined, tasks: [], notice: undefined };
  const read = () => snapshot;
  const publish = (next: Snapshot) => {
    snapshot = next;
    events.dispatchEvent(new Event('change'));
  };
  const subscribe = (listener: () => void) => {
    events.addEventListener('change', listener);
    return () => events.removeEventListener('change', listener);
  };
  const source = { getSnapshot: read, subscribe };

  const resources = createResourceProvider(
    {
      key: (id: string) => id,
      load: (id, signal) => remoteCall(ctx, backgroundEndpoints.list, { id }, signal),
    },
    signal,
    (error) => ctx.logger.error(error),
  );
  const resource = resources.follow(ctx.miniSessions.current.identity, signal);
  const refresh = resource.refresh;
  const update = () => {
    const active = ctx.miniSessions.current.identity.getSnapshot();
    const { data, error } = resource.getSnapshot();
    publish({
      active,
      tasks: data ?? [],
      notice: error,
      ...(active === snapshot.active && snapshot.request ? { request: snapshot.request } : {}),
    });
  };
  ctx.effect(() => resource.subscribe(update));
  ctx.effect(() => () => resources.dispose());
  ctx.miniProjections.register('background', {
    sync(_revision, reconnect, id) {
      return resources.invalidate((key) => reconnect || !id || key === id);
    },
  });
  update();

  type OutputProps = { task: Work; sessionId: string; signal: AbortSignal };
  function createOutput({ task, sessionId, signal }: OutputProps) {
    let content: { output: string; truncated: boolean; error: unknown } = {
      output: '',
      truncated: false,
      error: undefined,
    };
    const listeners = new Set<() => void>();
    let cursor = 0;
    let wanted = 0;
    let active = false;
    function update(next: typeof content) {
      if (signal.aborted) return;
      content = next;
      for (const notify of listeners) {
        try {
          notify();
        } catch (error) {
          ctx.logger.error(error);
        }
      }
    }
    signal.addEventListener('abort', () => listeners.clear(), { once: true });
    return {
      getSnapshot: () => content,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async load(next: number) {
        wanted = next;
        if (active || signal.aborted || cursor >= wanted) return;
        active = true;
        try {
          while (!signal.aborted && cursor < wanted) {
            const data = await remoteCall(
              ctx,
              backgroundEndpoints.output,
              { id: sessionId, work: task.id, after: cursor },
              signal,
            );
            if (signal.aborted || data.cursor <= cursor) break;
            const joined =
              (data.truncated ? '' : content.output) + data.chunks.map(({ text }) => text).join('');
            cursor = data.cursor;
            update({
              output: joined.slice(-1024 * 1024),
              truncated: content.truncated || data.truncated || joined.length > 1024 * 1024,
              error: undefined,
            });
          }
        } catch (error) {
          if (!signal.aborted) update({ ...content, error });
        } finally {
          active = false;
        }
      },
    };
  }
  const outputs = new WeakMap<AbortSignal, ReturnType<typeof createOutput>>();
  const Output = slots.bind(
    (owner: OutputProps) => {
      let output = outputs.get(owner.signal);
      if (!output) {
        output = createOutput(owner);
        outputs.set(owner.signal, output);
      }
      void output.load(owner.task.outputCursor);
      return {
        hooks: { content: output, labels: presentation },
        copy: (value: string) => {
          void navigator.clipboard.writeText(value).catch(report);
        },
      };
    },
    function Output({ task, useContent, useLabels, copy, t, formatError }) {
      const content = useContent((value) => value);
      const labels = useLabels((value) => value);
      const output = useRef<HTMLPreElement>(null);
      const following = useRef(true);
      const command = toolLabel(labels, task, 'input') ?? JSON.stringify(task.arguments, null, 2);
      const fallback =
        task.result?.content.join('\n') ||
        task.progress?.content?.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
      const text = content.output || fallback || (live(task) ? t('waitingOutput') : t('noOutput'));
      const warning = [
        content.truncated ? t('truncated') : '',
        toolLabel(labels, task, 'diagnostics'),
        content.error === undefined ? task.error : formatError(content.error),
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
              aria-label={t('copyInput')}
              title={t('copyInput')}
              onClick={() => copy(command)}
            >
              {t('copy')}
            </Button>
          </div>
          <div className="task-output-heading">
            <span>{t('output')}</span>
            <Button
              variant="quiet"
              aria-label={t('copyOutput')}
              title={t('copyOutput')}
              onClick={() => copy(text)}
            >
              {t('copy')}
            </Button>
          </div>
          <p className="task-notice" role="status">
            {warning}
          </p>
          <pre
            className="task-output"
            aria-label={t('taskOutput')}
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
    },
    'background',
  );

  const TaskRow = slots.bind(
    (owner: OutputProps & { now: number; expanded: boolean; toggle(): void }) => ({
      hooks: { labels: presentation },
      Output,
      cancel: () =>
        remoteCall(
          ctx,
          backgroundEndpoints.cancel,
          { id: owner.sessionId, work: owner.task.id },
          owner.signal,
        ),
      report,
    }),
    function TaskRow({
      task,
      sessionId,
      signal,
      now,
      expanded,
      toggle,
      useLabels,
      Output,
      cancel,
      report,
      t,
    }) {
      const labels = useLabels((value) => value);
      const [cancelling, setCancelling] = useState(false);
      const title = label(labels, task);
      const name = title + ' · ' + statusLabel(labels, task, t);
      let tone = statusTone[task.state];
      if (task.cancellationRequested && live(task)) tone = 'warning';
      else if (task.state === 'completed' && failedTool(task)) tone = 'danger';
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
              <span className="task-state ui-meta">{statusLabel(labels, task, t)}</span>
              <time>{duration(task, now, t)}</time>
              <span className={expanded ? 'task-chevron-open' : undefined}>
                <Icon name="chevron" />
              </span>
            </button>
            <Button
              variant="quiet"
              className="task-cancel"
              title={t('cancelTask')}
              aria-label={t('cancelNamed', { name: title })}
              hidden={!live(task)}
              disabled={cancelling || task.cancellationRequested}
              onClick={async () => {
                if (signal.aborted || !live(task) || task.cancellationRequested || cancelling) return;
                setCancelling(true);
                try {
                  await cancel();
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
    },
    'background',
  );

  slots.register(
    'header.actions',
    slots.bind(
      (_owner: SlotViewProps) => ({ hooks: { data: source }, TaskRow, refresh }),
      function TasksButton({ signal, useData, TaskRow, t, formatError }) {
        const data = useData((value) => value);
        const { active, tasks, notice, request } = data;
        const { trigger, panel, show, hide } = usePopover(signal, placement);
        const [expanded, setExpanded] = useState<string>();
        const [finishedOpen, setFinishedOpen] = useState<boolean>();
        const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
        const [open, setOpen] = useState(false);
        const [now, setNow] = useState(Date.now);
        useLayoutEffect(() => {
          hide();
          setExpanded(undefined);
          setFinishedOpen(undefined);
          setDismissed(new Set());
        }, [active]);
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
              aria-label={t('tasks')}
              aria-expanded={false}
              aria-controls="backgroundTasks"
              popoverTarget="backgroundTasks"
              title={t('runningFinished', { running: pending.length, finished: settled.length })}
              data-tone={pending.length ? 'info' : 'neutral'}
            >
              <span className="task-count">
                {t(total === 1 ? 'taskCount' : 'tasksCount', { count: total })}
              </span>
              <Icon name="chevron" />
            </button>
            <div
              ref={panel}
              id="backgroundTasks"
              className="background-task-list ui-popover"
              popover="auto"
              role="region"
              aria-label={t('tasks')}
              onToggle={({ currentTarget }) => {
                const visible = currentTarget.matches(':popover-open');
                setOpen(visible);
                if (visible) {
                  setNow(Date.now());
                } else setExpanded(undefined);
              }}
            >
              <p className="task-notice" role="status">
                {notice === undefined ? '' : formatError(notice)}
              </p>
              <section className="task-group" hidden={!pending.length}>
                <h3>
                  {t('running')} <span>{pending.length}</span>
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
                    <span>{t('finishedCount', { count: settled.length })}</span>
                  </button>
                  <button
                    type="button"
                    className="task-clear"
                    title={t('hideFinished')}
                    onClick={() => {
                      setDismissed(new Set([...dismissed, ...settled.map(({ id }) => id)]));
                      setFinishedOpen(undefined);
                      if (settled.some(({ id }) => id === expanded)) setExpanded(undefined);
                    }}
                  >
                    {t('clear')}
                  </button>
                </div>
                <div className="task-rows" hidden={!finished}>
                  {finished && rows(settled)}
                </div>
              </section>
            </div>
          </div>
        );
      },
      'background',
    ),
    { key: 'tasks' },
  );

  const Receipt = slots.bind(
    (owner: { taskId: string; sessionId: string; signal: AbortSignal }) => ({
      hooks: { data: source, labels: presentation },
      async inspect() {
        if (owner.signal.aborted) return;
        if (selection.activeConversation !== owner.sessionId) selection.selectConversation(owner.sessionId);
        await refresh();
        if (!owner.signal.aborted) publish({ ...snapshot, request: { id: owner.taskId } });
      },
    }),
    function Receipt({ taskId, sessionId, useData, useLabels, inspect, t }) {
      const { tasks, active } = useData((value) => value);
      const labels = useLabels((value) => value);
      const task = active === sessionId ? tasks.find(({ id }) => id === taskId) : undefined;
      return (
        <div className="task-receipt">
          <span>{task ? label(labels, task) + ' · ' + statusLabel(labels, task, t) : t('accepted')}</span>
          <Button variant="quiet" onClick={() => void inspect()}>
            {t('viewTask')}
          </Button>
        </div>
      );
    },
    'background',
  );

  slots.register(
    'conversation.record',
    presentation.renderer({
      output: ({ details }, { signal, sessionId }) =>
        typeof details?.workId === 'string' ? (
          <Receipt taskId={details.workId} sessionId={sessionId} signal={signal} />
        ) : undefined,
      status: ({ details }) => (details?.state === 'accepted' ? t('accepted') : undefined),
    }),
    { key: toolRecordOwner + ':start_background' },
  );
}

export default {
  inject: ['miniSelection', 'miniSessions', 'miniSlots', 'miniProjections', 'miniToolPresentation', 'locale'],
  apply: setup,
};
