import css from './style.module.css';
import type { SelectionPort } from '@mini-harness/conversation/client';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ToolCard, toolView as readToolView } from '@mini-harness/ui-tool';
import type { PropsLocale, TranslateNS } from '@mini-harness/ui-slots';
import { en, zh } from './locale.ts';
import type { Context } from '@mini-harness/cordis';
import type { Work } from '../index.ts';
import { createResourceProvider } from '@mini-harness/ui-runtime';
import { createNotifier } from '@mini-harness/ui-runtime';
import { useClipboardCopy, Button, Icon, StateDot, type StateDotState } from '@mini-harness/ui-primitives';

const statusDot = {
  queued: 'ongoing',
  running: 'ongoing',
  waiting: 'warning',
  completed: 'done',
  failed: 'error',
  cancelled: 'warning',
  interrupted: 'error',
} as const;
const live = ({ state }: Work) => ['queued', 'running', 'waiting'].includes(state);
const failedTool = ({ result }: Work) =>
  result && ['error', 'skipped', 'denied', 'cancelled'].includes(result.toolState);

function status(task: Work, t: TranslateNS<'background'>) {
  if (live(task)) return t(task.cancellationRequested ? 'cancelling' : task.state);
  const state = task.state === 'completed' && failedTool(task) ? 'failed' : task.state;
  const summary = task.result?.content[0]?.split('\n', 1)[0];
  if (!summary) return t(state);
  if (state === 'completed') return summary;
  return `${t(state)} · ${summary}`;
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

type TaskProps = PropsLocale<'background'> & {
  task: Work;
  sessionId: string;
  signal: AbortSignal;
  readOutput(
    id: string,
    work: string,
    after: number,
    signal: AbortSignal,
  ): Promise<{ cursor: number; truncated: boolean; chunks: { text: string }[] }>;
  cancelTask(id: string, work: string, signal: AbortSignal): Promise<unknown>;
  report(error: unknown): void;
};

function Output({ task, sessionId, signal, readOutput, t, formatError }: TaskProps) {
  const [content, setContent] = useState<{ output: string; truncated: boolean; error: unknown }>({
    output: '',
    truncated: false,
    error: undefined,
  });
  const cursor = useRef(0);
  const wanted = useRef(0);
  const loading = useRef(false);
  const lifetime = useRef<AbortController>(undefined);
  useEffect(() => {
    const own = new AbortController();
    lifetime.current = own;
    return () => {
      own.abort();
      if (lifetime.current === own) loading.current = false;
    };
  }, []);
  useEffect(() => {
    wanted.current = task.outputCursor;
    const generation = lifetime.current!;
    const own = AbortSignal.any([signal, generation.signal]);
    if (loading.current || own.aborted) return;
    loading.current = true;
    void (async () => {
      try {
        while (!own.aborted && cursor.current < wanted.current) {
          const data = await readOutput(sessionId, task.id, cursor.current, own);
          if (own.aborted || data.cursor <= cursor.current) break;
          cursor.current = data.cursor;
          setContent((previous) => {
            const joined =
              (data.truncated ? '' : previous.output) + data.chunks.map(({ text }) => text).join('');
            return {
              output: joined.slice(-1024 * 1024),
              truncated: previous.truncated || data.truncated || joined.length > 1024 * 1024,
              error: undefined,
            };
          });
        }
      } catch (error) {
        if (!own.aborted) setContent((previous) => ({ ...previous, error }));
      } finally {
        if (lifetime.current === generation) loading.current = false;
      }
    })();
  }, [task.outputCursor, task.id, sessionId, signal, readOutput]);
  const output = useRef<HTMLPreElement>(null);
  const following = useRef(true);
  const command = JSON.stringify(task.arguments, null, 2);
  const fallback =
    task.result?.content.join('\n') ||
    task.progress?.content?.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
  const text = content.output || fallback || (live(task) ? t('waitingOutput') : t('noOutput'));
  const inputCopy = useClipboardCopy(command);
  const outputCopy = useClipboardCopy(text);
  const warning = [
    content.truncated ? t('truncated') : '',
    content.error === undefined ? task.error : formatError(content.error),
  ]
    .filter(Boolean)
    .join(' · ');
  useLayoutEffect(() => {
    if (following.current && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [text]);
  return (
    <div className={css['task-detail']!}>
      <div className={css['task-input']!} hidden={!command}>
        <pre>{command}</pre>
        <Button
          icon={inputCopy.status === 'copied' ? 'check' : 'copy'}
          label={inputCopy.status === 'copied' ? t('copied') : t('copyInput')}
          title={inputCopy.status === 'error' ? t('copyUnavailable') : undefined}
          size="sm"
          disabled={inputCopy.status === 'pending' || inputCopy.status === 'copied'}
          onClick={inputCopy.onCopy}
        />
      </div>
      <div className={css['task-output-heading']!}>
        <span>{t('output')}</span>
        <Button
          icon={outputCopy.status === 'copied' ? 'check' : 'copy'}
          label={outputCopy.status === 'copied' ? t('copied') : t('copyOutput')}
          title={outputCopy.status === 'error' ? t('copyUnavailable') : undefined}
          size="sm"
          disabled={outputCopy.status === 'pending' || outputCopy.status === 'copied'}
          onClick={outputCopy.onCopy}
        />
      </div>
      <p className={css['task-notice']!} role="status">
        {warning}
      </p>
      <pre
        className={css['task-output']!}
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
}
function TaskRow({
  task,
  sessionId,
  signal,
  now,
  expanded,
  toggle,
  readOutput,
  cancelTask,
  report,
  t,
  text,
  formatError,
}: TaskProps & { now: number; expanded: boolean; toggle(): void }) {
  const argument =
    Object.values(task.arguments).find(
      (value): value is string => typeof value === 'string' && value !== '',
    ) ?? JSON.stringify(task.arguments);
  const title = task.name + ' · ' + argument.split('\n', 1)[0];
  const [cancelling, setCancelling] = useState(false);
  const stateText = status(task, t);
  const name = task.name + ' · ' + argument + ' · ' + stateText;
  let state: StateDotState = statusDot[task.state];
  if (task.cancellationRequested && live(task)) state = 'warning';
  else if (task.state === 'completed' && failedTool(task)) state = 'error';
  return (
    <div>
      <div className={css['task-line']!}>
        <button
          type="button"
          className={css['task-row']!}
          title={name}
          aria-label={name}
          aria-expanded={expanded}
          onClick={toggle}
        >
          <StateDot state={state} />
          <span className={css['task-label']!}>{title}</span>
          <span className={css['task-state']!}>{stateText}</span>
          <time>{duration(task, now, t)}</time>
          <Icon name="chevron" className={css['task-chevron']!} />
        </button>
        <Button
          icon="stop"
          className={css['task-cancel']!}
          title={t('cancelTask')}
          label={t('cancelNamed', { name: title })}
          hidden={!live(task)}
          disabled={cancelling || !live(task) || task.cancellationRequested}
          onClick={async () => {
            setCancelling(true);
            try {
              await cancelTask(sessionId, task.id, signal);
            } catch (error) {
              if (!signal.aborted) report(error);
            } finally {
              if (!signal.aborted) setCancelling(false);
            }
          }}
        />
      </div>
      {expanded && (
        <Output
          task={task}
          sessionId={sessionId}
          signal={signal}
          readOutput={readOutput}
          cancelTask={cancelTask}
          report={report}
          t={t}
          text={text}
          formatError={formatError}
        />
      )}
    </div>
  );
}

export function setup(ctx: Context) {
  const remote = ctx['remote.background'];
  ctx.locale.register('background', { en, zh });
  const slots = ctx.miniSlots;
  const selection: SelectionPort = ctx.miniSelection;
  const current = ctx.miniSessions.current.identity;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const signal = ctx.fiber.signal;
  const notifications = createNotifier(signal, (error) => ctx.logger.error(error));
  let requested: { sessionId: string; id: string } | undefined;
  const request = (next: typeof requested) => {
    requested = next;
    notifications.notify();
  };
  const requests = { getSnapshot: () => requested, subscribe: notifications.subscribe };
  ctx.effect(() => current.subscribe(() => request(undefined)));

  const resources = createResourceProvider(
    {
      key: (id: string) => id,
      load: async (id, signal) => ({
        id,
        tasks: await remote.list({ id }, signal),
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

  slots.inject('header.actions', () =>
    slots.register(
      {
        name: 'header.actions',
        id: 'tasks',
        inject: () => ({
          hooks: { current, request: requests },
          keyedHooks: { data: resources.source },
          readOutput: (id: string, work: string, after: number, signal: AbortSignal) =>
            remote.output({ id, work, after }, signal),
          cancelTask: (id: string, work: string, signal: AbortSignal) => remote.cancel({ id, work }, signal),
          report,
        }),
        locale: 'background',
      },
      function TasksButton({
        signal,
        useData,
        useCurrent,
        useRequest,
        readOutput,
        cancelTask,
        report,
        t,
        text,
        formatError,
      }) {
        const active = useCurrent((value) => value);
        const { data, error: notice } = useData(active, (value) => value);
        const tasks = data && data.id === active ? data.tasks : [];
        const request = useRequest((value) => (value?.sessionId === active ? value : undefined));
        const trigger = useRef<HTMLButtonElement>(null);
        const panel = useRef<HTMLDivElement>(null);
        const [expanded, setExpanded] = useState<string>();
        const [finishedOpen, setFinishedOpen] = useState<boolean>();
        const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
        const [open, setOpen] = useState(false);
        const [now, setNow] = useState(Date.now);
        useLayoutEffect(() => {
          if (panel.current?.matches(':popover-open')) panel.current.hidePopover();
          setExpanded(undefined);
          setFinishedOpen(undefined);
          setDismissed(new Set());
        }, [active]);
        useLayoutEffect(() => {
          if (!request) return;
          setDismissed((previous) => new Set([...previous].filter((id) => id !== request.id)));
          if (tasks.some((task) => task.id === request.id && !live(task))) setFinishedOpen(true);
          setExpanded(request.id);
          if (panel.current && trigger.current)
            (
              panel.current as HTMLElement & { showPopover(options: { source: HTMLElement }): void }
            ).showPopover({ source: trigger.current });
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
          if (hidden && panel.current?.matches(':popover-open')) panel.current.hidePopover();
        }, [hidden]);
        const rows = (items: readonly Work[]) =>
          active &&
          items.map((task) => (
            <TaskRow
              key={active + ':' + task.id}
              task={task}
              readOutput={readOutput}
              cancelTask={cancelTask}
              report={report}
              t={t}
              text={text}
              formatError={formatError}
              sessionId={active}
              signal={signal}
              now={now}
              expanded={task.id === expanded}
              toggle={() => setExpanded(task.id === expanded ? undefined : task.id)}
            />
          ));
        return (
          <div className={css['background-tasks']!} hidden={hidden}>
            <Button
              variant="ghost"
              size="sm"
              ref={trigger}
              className={css['task-trigger']!}
              aria-label={t('tasks')}
              aria-expanded={open}
              aria-controls="backgroundTasks"
              popoverTarget="backgroundTasks"
              title={t('runningFinished', { running: pending.length, finished: settled.length })}
              data-tone={pending.length ? 'info' : 'neutral'}
            >
              <span>{t(total === 1 ? 'taskCount' : 'tasksCount', { count: total })}</span>
              <Icon name="chevron" />
            </Button>
            <div
              ref={panel}
              id="backgroundTasks"
              className={css['background-task-list']!}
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
              <p className={css['task-notice']!} role="status">
                {notice === undefined ? '' : formatError(notice)}
              </p>
              <section className={css['task-group']!} hidden={!pending.length}>
                <h3>
                  {t('running')} <span>{pending.length}</span>
                </h3>
                <div>{rows(pending)}</div>
              </section>
              <section className={css['task-group']!} hidden={!settled.length}>
                <div className={css['task-group-header']!}>
                  <button
                    type="button"
                    className={css['task-group-toggle']!}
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
                    className={css['task-clear']!}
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
                <div hidden={!finished}>{finished && rows(settled)}</div>
              </section>
            </div>
          </div>
        );
      },
    ),
  );

  slots.inject('conversation.tool-view', () =>
    slots.register(
      {
        name: 'conversation.tool-view',
        key: 'start_background',
        locale: 'background',
        inject: (sessionId) => ({
          hooks: { data: resources.source(sessionId) },
          async inspect(taskId: string, signal: AbortSignal) {
            if (signal.aborted) return;
            if (selection.activeConversation !== sessionId) selection.selectConversation(sessionId);
            try {
              await resources.refresh(sessionId);
              if (!signal.aborted && current.getSnapshot() === sessionId) request({ sessionId, id: taskId });
            } catch (error) {
              if (!signal.aborted) report(error);
            }
          },
        }),
      },
      function Receipt(props) {
        const { useData, inspect, signal, t } = props;
        const tool = readToolView(props);
        const taskId = typeof tool.details?.workId === 'string' ? tool.details.workId : undefined;
        const data = useData((value) => value.data);
        const task = taskId ? data?.tasks.find(({ id }) => id === taskId) : undefined;
        let receipt: ReactNode;
        if (taskId) {
          let summary = t('accepted');
          if (task) summary = task.name + ' · ' + status(task, t);
          receipt = (
            <div className={css['task-receipt']!}>
              <span>{summary}</span>
              <Button variant="ghost" onClick={() => void inspect(taskId, signal)}>
                {t('viewTask')}
              </Button>
            </div>
          );
        }
        return (
          <ToolCard
            {...props}
            preview={
              typeof (tool.arguments as Record<string, unknown> | undefined)?.tool === 'string'
                ? (tool.arguments as { tool: string }).tool
                : undefined
            }
            status={tool.details?.state === 'accepted' ? t('accepted') : undefined}
          >
            {receipt}
          </ToolCard>
        );
      },
    ),
  );
  slots.inject('conversation.tool-view', () =>
    slots.register(
      { name: 'conversation.tool-view', key: 'background_control', locale: 'background' },
      function BackgroundControl(props) {
        const args = readToolView(props).arguments as Record<string, unknown> | undefined;
        const preview = [args?.action, args?.workId]
          .filter((value): value is string => typeof value === 'string')
          .join(' · ');
        return <ToolCard {...props} preview={preview} />;
      },
    ),
  );
}
