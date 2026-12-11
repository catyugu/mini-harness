import './style.css';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type {
  ToolView,
  ToolViewProps,
  ToolLabels,
} from '@mini-harness/client-conversation/browser/tool-view';
import { composerIdentity } from '@mini-harness/client-conversation/browser/composer-api';
import type { SlotViewProps, SlotProps, SlotView, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';
import type { Context } from 'mini-harness/cordis';
import type { Work } from '@mini-harness/background/work';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import { backgroundEndpoints } from '@mini-harness/background/endpoints';
import {
  Button,
  DisclosureRow,
  Icon,
  PanelHeader,
  usePopover,
  type FloatingOptions,
} from '@mini-harness/ui-components';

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
type ToolViews = readonly SlotView<SlotProps<'tool.call.toolview'>, ToolLabels>[];

function toolLabel(labels: ToolViews, task: Work, field: 'input' | 'summary' | 'diagnostics') {
  return labels.find((view) => view.key === task.tool)?.metadata[field]?.(toolView(task));
}
const label = (labels: ToolViews, task: Work) => toolLabel(labels, task, 'input') || task.name;
const statusLabel = (labels: ToolViews, task: Work, t: TranslateNS<'background'>) =>
  toolLabel(labels, task, 'summary') || status(task, t);

function setup(ctx: Context) {
  ctx.locale.register('background', { en, zh });
  const slots = ctx.miniSlots;
  const resources = createResourceProvider(
    {
      key: (id: string) => id,
      load: async (id, signal) => ({
        id,
        tasks: await remoteCall(ctx, backgroundEndpoints.list, { id }, signal),
      }),
    },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );

  ctx.miniProjections.register('background', {
    sync(_revision, reconnect, id) {
      return resources.invalidate((key) => reconnect || !id || key === id);
    },
  });

  type OutputProps = SlotViewProps<'session'> & { task: Work };
  function createOutput({ task, scope, signal }: OutputProps) {
    let content: { output: string; truncated: boolean; error: unknown } = {
      output: '',
      truncated: false,
      error: undefined,
    };
    const notifications = createNotifier(signal, (error) => ctx.logger.error(error));
    let cursor = 0;
    let wanted = 0;
    let active = false;
    function update(next: typeof content) {
      if (signal.aborted) return;
      content = next;
      notifications.notify();
    }
    return {
      getSnapshot: () => content,
      subscribe: notifications.subscribe,
      async load(next: number) {
        wanted = next;
        if (active || signal.aborted || cursor >= wanted) return;
        active = true;
        try {
          while (!signal.aborted && cursor < wanted) {
            const data = await remoteCall(
              ctx,
              backgroundEndpoints.output,
              { id: scope.sessionId, work: task.id, after: cursor },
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
  const Output = slots.bind(
    (owner: Observable<OutputProps>, viewSignal) => {
      const output = createOutput({ ...owner.getSnapshot(), signal: viewSignal });
      const load = () => void output.load(owner.getSnapshot().task.outputCursor);
      load();
      const unwatch = owner.subscribe(load);
      viewSignal.addEventListener('abort', unwatch, { once: true });
      return {
        hooks: { content: output, labels: slots.outlet('tool.call.toolview') },
        copy(value: string) {
          const identity = composerIdentity(owner.getSnapshot().scope);
          void navigator.clipboard.writeText(value).catch((error) => {
            if (!viewSignal.aborted) ctx.emit('conversation/feedback', error, identity);
          });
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
    (
      owner: Observable<OutputProps & { now: number; expanded: boolean; toggle(open: boolean): void }>,
      signal,
    ) => ({
      hooks: { labels: slots.outlet('tool.call.toolview') },
      Output,
      async cancel() {
        const { scope, task } = owner.getSnapshot();
        const identity = composerIdentity(scope);
        try {
          await remoteCall(ctx, backgroundEndpoints.cancel, { id: scope.sessionId, work: task.id }, signal);
        } catch (error) {
          if (!signal.aborted) ctx.emit('conversation/feedback', error, identity);
        }
      },
    }),
    function TaskRow({ task, scope, signal, now, expanded, toggle, useLabels, Output, cancel, t }) {
      const labels = useLabels((value) => value);
      const [cancelling, setCancelling] = useState(false);
      const title = label(labels, task);
      let tone = statusTone[task.state];
      if (task.cancellationRequested && live(task)) tone = 'warning';
      else if (task.state === 'completed' && failedTool(task)) tone = 'danger';
      return (
        <DisclosureRow
          className="task-item"
          open={expanded}
          onToggle={({ currentTarget }) => toggle(currentTarget.open)}
          title={
            <>
              <span className="ui-status-dot" aria-hidden="true" data-tone={tone} />
              <span className="task-kind ui-meta" hidden={task.name === title}>
                {task.name}
              </span>
              <span className="ui-fill ui-truncate" title={title}>
                {title}
              </span>
              <span className="task-state ui-meta">{statusLabel(labels, task, t)}</span>
              <time>{duration(task, now, t)}</time>
              {live(task) && (
                <Button
                  variant="quiet"
                  className="task-cancel"
                  title={t('cancelTask')}
                  aria-label={t('cancelNamed', { name: title })}
                  disabled={cancelling || task.cancellationRequested}
                  onClick={async (event) => {
                    event.preventDefault();
                    if (signal.aborted || task.cancellationRequested || cancelling) return;
                    setCancelling(true);
                    try {
                      await cancel();
                    } finally {
                      if (!signal.aborted) setCancelling(false);
                    }
                  }}
                >
                  <Icon name="stop" />
                </Button>
              )}
            </>
          }
        >
          {expanded && <Output task={task} scope={scope} signal={signal} />}
        </DisclosureRow>
      );
    },
    'background',
  );

  const Tasks = slots.bind(
    (owner: Observable<SlotViewProps<'session'> & { taskId?: string }>, signal) => ({
      hooks: {
        data: resources.acquire(owner.getSnapshot().scope.sessionId, signal),
        labels: slots.outlet('tool.call.toolview'),
      },
      TaskRow,
    }),
    function Tasks({ signal, scope, taskId, useData, useLabels, TaskRow, t, formatError }) {
      const { data, error: notice } = useData((value) => value);
      const tasks = data?.tasks ?? [];
      const labels = useLabels((value) => value);
      const receipt = tasks.find((task) => task.id === taskId);
      const panelId = useId();
      const { trigger, panel, hide } = usePopover(signal, placement);
      const [expanded, setExpanded] = useState<string>();
      const [finishedOpen, setFinishedOpen] = useState<boolean>();
      const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
      const [open, setOpen] = useState(false);
      const [now, setNow] = useState(Date.now);
      useEffect(() => {
        if (!open) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
      }, [open]);
      const pending = tasks.filter(live);
      const settled = tasks.filter((task) => !live(task) && !dismissed.has(task.id));
      const finished = finishedOpen ?? !pending.length;
      useLayoutEffect(() => {
        if (open && receipt && !live(receipt)) setFinishedOpen(true);
      }, [open, receipt?.id, receipt?.state]);
      const total = pending.length + settled.length;
      const hidden = !taskId && !total && !notice;
      useLayoutEffect(() => {
        if (hidden) hide();
      }, [hidden]);
      const rows = (items: readonly Work[]) =>
        items.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            scope={scope}
            signal={signal}
            now={now}
            expanded={task.id === expanded}
            toggle={(next) =>
              setExpanded((previous) => {
                if (next) return task.id;
                if (previous !== task.id) return previous;
              })
            }
          />
        ));
      let caption = t(total === 1 ? 'taskCount' : 'tasksCount', { count: total });
      let receiptLabel = t('accepted');
      if (taskId) caption = t('viewTask');
      if (receipt) receiptLabel = label(labels, receipt) + ' · ' + statusLabel(labels, receipt, t);
      return (
        <div className={taskId ? 'task-receipt' : 'background-tasks'} hidden={hidden}>
          {taskId && <span>{receiptLabel}</span>}
          <button
            ref={trigger}
            type="button"
            className="link-button ui-disclosure-trigger"
            aria-label={taskId ? t('viewTask') : t('tasks')}
            aria-expanded={false}
            aria-controls={panelId}
            popoverTarget={panelId}
            title={t('runningFinished', { running: pending.length, finished: settled.length })}
            data-tone={pending.length ? 'info' : 'neutral'}
          >
            <span>{caption}</span>
            <Icon name="chevron" />
          </button>
          <div
            ref={panel}
            id={panelId}
            className="background-task-list ui-popover"
            popover="auto"
            role="region"
            aria-label={t('tasks')}
            onToggle={(event) => {
              if (event.target !== event.currentTarget) return;
              const visible = event.currentTarget.matches(':popover-open');
              setOpen(visible);
              if (!visible) {
                setExpanded(undefined);
                return;
              }
              setNow(Date.now());
              if (taskId) {
                setDismissed((previous) => new Set([...previous].filter((id) => id !== taskId)));
                if (receipt && !live(receipt)) setFinishedOpen(true);
                setExpanded(taskId);
              }
            }}
          >
            <p className="task-notice" role="status">
              {notice === undefined ? '' : formatError(notice)}
            </p>
            <section className="task-group" hidden={!pending.length}>
              <PanelHeader title={t('running')} actions={<span>{pending.length}</span>} />
              {rows(pending)}
            </section>
            <DisclosureRow
              className="task-group"
              hidden={!settled.length}
              open={finished}
              onToggle={({ currentTarget }) => {
                if (currentTarget.open === finished) return;
                setFinishedOpen(currentTarget.open);
                if (!currentTarget.open && settled.some(({ id }) => id === expanded)) setExpanded(undefined);
              }}
              title={
                <>
                  <span className="ui-fill">{t('finishedCount', { count: settled.length })}</span>
                  <Button
                    variant="quiet"
                    title={t('hideFinished')}
                    onClick={(event) => {
                      event.preventDefault();
                      setDismissed(new Set([...dismissed, ...settled.map(({ id }) => id)]));
                      setFinishedOpen(undefined);
                      if (settled.some(({ id }) => id === expanded)) setExpanded(undefined);
                    }}
                  >
                    {t('clear')}
                  </Button>
                </>
              }
            >
              {finished && rows(settled)}
            </DisclosureRow>
          </div>
        </div>
      );
    },
    'background',
  );
  slots.register('conversation.session.header.actions', Tasks, { id: 'tasks' });

  const Receipt = slots.bind(
    (_owner: Observable<ToolViewProps>) => ({ Tasks }),
    ({ tool, signal, scope, Tasks }) => {
      if (typeof tool.details?.workId === 'string')
        return <Tasks taskId={tool.details.workId} signal={signal} scope={scope} />;
      const content = tool.content?.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
      return content && <pre className="code-block">{content}</pre>;
    },
    'background',
  );
  const Status = slots.bind(
    (_owner: Observable<ToolViewProps>) => ({}),
    ({ tool, t, text }) => {
      if (tool.details?.state === 'accepted') return <>{text({ en: en.accepted, zh: zh.accepted })}</>;
      return <>{t(tool.state)}</>;
    },
    'tools',
  );
  slots.register('tool.call.toolview', slots.factory('tool.call.card', { output: Receipt, status: Status }), {
    key: 'start_background',
    metadata: { title: { en: 'Start background task', zh: '启动后台任务' } },
  });
}

export default {
  inject: ['miniSlots', 'miniProjections', 'locale'],
  apply: setup,
};
