import css from './style.module.css';
import type { ClientSessions } from '@mini-harness/client-sessions/client';
import type { SelectionPort } from '@mini-harness/session-selection/client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ToolCard, toolView, type ToolView } from '@mini-harness/tool-presentation/frontend/browser';
import type { SlotComponentPropsOf, PropsLocale, InjectFace, TranslateNS } from '@mini-harness/ui-slots';
import { en, zh } from './locale.ts';
import { registerConfiguration } from './configuration.tsx';
import type { Context } from '@mini-harness/cordis';
import { isRunning, type RunSummary } from '@mini-harness/conversation-stream';
import { surfaceStyles, Button, Icon, StateDot, type StateDotState } from '@mini-harness/ui-primitives';

function runStatus(run: RunSummary | undefined, waitingForUser: boolean, t: TranslateNS<'subagents'>) {
  return t(waitingForUser ? 'waiting' : (run?.state ?? 'idle'));
}

function duration(run: RunSummary, now: number, t: TranslateNS<'subagents'>) {
  const seconds = Math.max(
    0,
    Math.floor(((run.finishedAt ? Date.parse(run.finishedAt) : now) - Date.parse(run.createdAt)) / 1000),
  );
  return seconds < 60
    ? t('seconds', { count: seconds })
    : t('minutesSeconds', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
}

function childReceipt({ details }: ToolView) {
  const sessionId = details?.sessionId;
  const runId = details?.runId;
  if (typeof sessionId === 'string' && typeof runId === 'string') return { sessionId, runId };
}

function registerChildToolViews(ctx: Context, sessions: ClientSessions, selection: SelectionPort) {
  const inject = () => ({
    hooks: { sessions },
    open: (id: string, owner: string) => {
      if (sessions.find(id)?.ownerId === owner) selection.selectConversation(id);
    },
  });
  function View(
    props: SlotComponentPropsOf<'conversation.tool-view'> &
      InjectFace<ReturnType<typeof inject>> &
      PropsLocale<'subagents'>,
  ) {
    const { scopeId: ownerId, signal, useSessions, open, t } = props;
    const tool = toolView(props);
    const args = tool.arguments as Record<string, unknown> | undefined;
    const preview = typeof args?.task === 'string' ? args.task : undefined;
    const receipt = childReceipt(tool);
    const child = useSessions((entries) =>
      entries.find((item) => item.id === receipt?.sessionId && item.ownerId === ownerId),
    );
    if (!receipt) return <ToolCard {...props} preview={preview} />;
    let summary: string;
    if (child) summary = child.title + ' · ' + runStatus(child.run, child.waitingForUser, t);
    else summary = t('receipt', receipt);
    return (
      <ToolCard {...props} preview={preview} status={t('accepted')}>
        <div>
          <span className={css['subagent-receipt']!}>{summary}</span>
          {child && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (!signal.aborted) open(receipt.sessionId, ownerId);
              }}
            >
              <Icon name="chevron" />
              {t('openChild')}
            </Button>
          )}
        </div>
      </ToolCard>
    );
  }
  for (const key of ['spawn', 'fork'])
    ctx.miniSlots.inject('conversation.tool-view', () =>
      ctx.miniSlots.register({ name: 'conversation.tool-view', key, inject, locale: 'subagents' }, View),
    );
  for (const key of ['send_message', 'subagent_control'])
    ctx.miniSlots.inject('conversation.tool-view', () =>
      ctx.miniSlots.register(
        { name: 'conversation.tool-view', key, locale: 'subagents' },
        function AgentControl(props) {
          const args = toolView(props).arguments as Record<string, unknown> | undefined;
          const preview = [args?.action, args?.sessionId, args?.mode]
            .filter((value): value is string => typeof value === 'string')
            .join(' · ');
          return <ToolCard {...props} preview={preview} />;
        },
      ),
    );
}

function stateDot(run: RunSummary | undefined, waiting: boolean): StateDotState {
  if (waiting || run?.state === 'cancelled') return 'warning';
  if (isRunning(run)) return 'ongoing';
  if (run?.state === 'completed') return 'done';
  return run?.state === 'failed' || run?.state === 'interrupted' ? 'error' : 'idle';
}

export const setup = (ctx: Context) => {
  ctx.locale.register('subagents', { en, zh });
  ctx.inject(['miniConfig', 'miniModels'], registerConfiguration);
  const { miniSessions: sessions, miniSelection: selection } = ctx;
  const hooks = { sessions, selection };
  const select = (id: string) => selection.selectConversation(id);

  ctx.miniSlots.inject('header.context', () =>
    ctx.miniSlots.register(
      {
        name: 'header.context',
        id: 'parent-conversations',
        inject: () => ({ hooks, select }),
        locale: 'subagents',
      },
      function Ancestors({ signal, useSessions, useSelection, select, t }) {
        const entries = useSessions((value) => value);
        const selected = useSelection((value) => value.sessionId);
        const find = (id: string | undefined) => entries.find((item) => item.id === id);
        const parents = [];
        for (let id = find(selected)?.ownerId; id; ) {
          const parent = find(id);
          if (!parent) break;
          parents.unshift(parent);
          id = parent.ownerId;
        }
        if (!parents.length) return null;
        return (
          <nav className={css['parent-conversations']!} aria-label={t('parents')}>
            {parents.map(({ id, title }) => (
              <span key={id}>
                <Button
                  variant="ghost"
                  size="sm"
                  title={title}
                  className={css['parent-conversation']!}
                  onClick={() => {
                    if (!signal.aborted) select(id);
                  }}
                >
                  {title}
                </Button>
                <Icon name="chevron" />
              </span>
            ))}
          </nav>
        );
      },
    ),
  );

  ctx.miniSlots.inject('header.actions', () =>
    ctx.miniSlots.register(
      { name: 'header.actions', id: 'subagents', inject: () => ({ hooks, select }), locale: 'subagents' },
      function Subagents({ signal, useSessions, useSelection, select, t }) {
        const entries = useSessions((value) => value);
        const selected = useSelection((value) => value.sessionId);
        const children = selected ? entries.filter(({ ownerId }) => ownerId === selected) : [];
        const waiting = children.filter(({ waitingForUser }) => waitingForUser).length;
        const running = children.filter(
          ({ run, waitingForUser }) => !waitingForUser && isRunning(run),
        ).length;
        let summaryTone = 'neutral';
        if (waiting) summaryTone = 'warning';
        else if (running) summaryTone = 'info';
        const panel = useRef<HTMLDivElement>(null);
        const [open, setOpen] = useState(false);
        const [now, setNow] = useState(Date.now);
        useLayoutEffect(() => {
          if (panel.current?.matches(':popover-open')) panel.current.hidePopover();
        }, [selected]);
        useEffect(() => {
          if (!open) return;
          const timer = setInterval(() => setNow(Date.now()), 1000);
          return () => clearInterval(timer);
        }, [open]);
        return (
          <div className={css['subagent-tasks']!} hidden={!children.length}>
            <Button
              variant="ghost"
              size="sm"
              className={css['subagent-trigger']!}
              aria-label={t('subagents')}
              aria-expanded={open}
              aria-controls="subagentTasks"
              popoverTarget="subagentTasks"
              data-tone={summaryTone}
              title={t('summary', { running, waiting, finished: children.length - running - waiting })}
            >
              <span>{t('count', { count: children.length })}</span>
              <Icon name="chevron" />
            </Button>
            <div
              ref={panel}
              id="subagentTasks"
              className={css['subagent-list']! + ' ' + surfaceStyles.popover}
              popover="auto"
              role="region"
              aria-label={t('subagents')}
              onToggle={({ currentTarget }) => {
                const visible = currentTarget.matches(':popover-open');
                if (visible) setNow(Date.now());
                setOpen(visible);
              }}
            >
              {children.map(({ id, title, run, waitingForUser }) => (
                <button
                  key={id}
                  type="button"
                  className={css['subagent-row']!}
                  title={title}
                  aria-label={t('openConversation', { title })}
                  data-child-session={id}
                  data-state={waitingForUser ? 'waiting-for-user' : (run?.state ?? 'idle')}
                  onClick={() => {
                    if (signal.aborted) return;
                    panel.current?.hidePopover();
                    select(id);
                  }}
                >
                  <StateDot className={css['subagent-dot']!} state={stateDot(run, waitingForUser)} />
                  <span className={css['subagent-title']!}>{title}</span>
                  <span className={css['subagent-status']!}>{runStatus(run, waitingForUser, t)}</span>
                  <time>{run && duration(run, now, t)}</time>
                  <Icon name="chevron" />
                </button>
              ))}
            </div>
          </div>
        );
      },
    ),
  );
  registerChildToolViews(ctx, sessions, selection);
};
