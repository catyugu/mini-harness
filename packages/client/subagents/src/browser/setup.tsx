import './style.css';
import { useEffect, useLayoutEffect, useState } from 'react';
import type { ToolPartProps, ToolView } from '@mini-harness/client-conversation/browser/tool-presentation';
import type { SlotOwnerProps, SlotViewProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';
import { registerConfiguration } from './configuration.tsx';
import type { Context } from 'mini-harness/cordis';
import { isRunning, type RunSummary } from '@mini-harness/conversation/stream';
import {
  Button,
  Icon,
  StateDot,
  usePopover,
  type FloatingOptions,
  type StateDotState,
} from '@mini-harness/ui-components';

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

function registerChildToolViews(ctx: Context) {
  const { miniSessions: sessions, miniSelection: selection } = ctx;
  const Receipt = ctx.miniSlots.bind(
    (_owner: SlotViewProps & { sessionId: string; runId: string; ownerId: string }) => ({
      hooks: { sessions },
      open: (id: string, owner: string) => {
        if (sessions.find(id)?.ownerId === owner) selection.selectConversation(id);
      },
    }),
    function Receipt({ sessionId, runId, ownerId, signal, useSessions, open, t }) {
      const child = useSessions((entries) =>
        entries.find((item) => item.id === sessionId && item.ownerId === ownerId),
      );
      return (
        <div>
          <span className="subagent-receipt">
            {child
              ? child.title + ' · ' + runStatus(child.run, child.waitingForUser, t)
              : t('receipt', { sessionId, runId })}
          </span>
          {child && (
            <Button
              variant="quiet"
              data-size="compact"
              onClick={() => {
                if (!signal.aborted) open(sessionId, ownerId);
              }}
            >
              <Icon name="chevron" />
              {t('openChild')}
            </Button>
          )}
        </div>
      );
    },
    'subagents',
  );
  function Output({ tool, sessionId, signal, children }: ToolPartProps) {
    const receipt = childReceipt(tool);
    return receipt ? <Receipt {...receipt} ownerId={sessionId} signal={signal} /> : children;
  }
  const Status = ctx.miniSlots.bind(
    (_owner: ToolPartProps) => ({}),
    ({ tool, children, t }) => (childReceipt(tool) ? t('accepted') : children),
    'subagents',
  );
  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps & SlotOwnerProps<'conversation.tool-view'>) => ({}),
    ({ record, sessionId, renderFactorySlot }) =>
      renderFactorySlot(
        'conversation.tool-card',
        { record, sessionId },
        { slots: { output: Output, status: Status } },
      ),
    'subagents',
  );
  for (const key of ['spawn', 'fork']) ctx.miniSlots.register('conversation.tool-view', View, { key });
}

const placement: FloatingOptions = {};

function stateDot(run: RunSummary | undefined, waiting: boolean): StateDotState {
  if (waiting || run?.state === 'cancelled') return 'warning';
  if (isRunning(run)) return 'ongoing';
  if (run?.state === 'completed') return 'done';
  return run?.state === 'failed' || run?.state === 'interrupted' ? 'error' : 'idle';
}

const setup = (ctx: Context) => {
  ctx.locale.register('subagents', { en, zh });
  ctx.inject(['miniConfig', 'miniModels'], registerConfiguration);
  const { miniSessions: sessions, miniSelection: selection } = ctx;
  const hooks = { sessions, selection };
  const select = (id: string) => selection.selectConversation(id);
  const Ancestors = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({ hooks, select }),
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
        <nav className="parent-conversations" aria-label={t('parents')}>
          {parents.map(({ id, title }) => (
            <span key={id}>
              <Button
                variant="quiet"
                data-size="compact"
                title={title}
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
    'subagents',
  );
  ctx.miniSlots.register('header.context', Ancestors, { key: 'parent-conversations' });

  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({ hooks, select }),
    function Subagents({ signal, useSessions, useSelection, select, t }) {
      const entries = useSessions((value) => value);
      const selected = useSelection((value) => value.sessionId);
      const children = selected ? entries.filter(({ ownerId }) => ownerId === selected) : [];
      const waiting = children.filter(({ waitingForUser }) => waitingForUser).length;
      const running = children.filter(({ run, waitingForUser }) => !waitingForUser && isRunning(run)).length;
      let summaryTone = 'neutral';
      if (waiting) summaryTone = 'warning';
      else if (running) summaryTone = 'info';
      const { trigger, panel, hide } = usePopover(signal, placement);
      const [open, setOpen] = useState(false);
      const [now, setNow] = useState(Date.now);
      useLayoutEffect(hide, [selected]);
      useEffect(() => {
        if (!open) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
      }, [open]);
      return (
        <div className="subagent-tasks" hidden={!children.length}>
          <Button
            variant="quiet"
            data-size="compact"
            ref={trigger}
            className="ui-disclosure-trigger"
            aria-label={t('subagents')}
            aria-expanded={false}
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
            className="ui-popover subagent-list"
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
                className="subagent-row"
                title={title}
                aria-label={t('openConversation', { title })}
                data-child-session={id}
                data-state={waitingForUser ? 'waiting-for-user' : (run?.state ?? 'idle')}
                onClick={() => {
                  if (signal.aborted) return;
                  hide();
                  select(id);
                }}
              >
                <StateDot className="subagent-dot" state={stateDot(run, waitingForUser)} />
                <span className="subagent-title ui-truncate">{title}</span>
                <span className="subagent-status ui-meta">{runStatus(run, waitingForUser, t)}</span>
                <time>{run && duration(run, now, t)}</time>
                <Icon name="chevron" />
              </button>
            ))}
          </div>
        </div>
      );
    },
    'subagents',
  );
  ctx.miniSlots.register('header.actions', View, { key: 'subagents' });
  registerChildToolViews(ctx);
};
export default {
  inject: ['miniSelection', 'miniSessions', 'miniSlots', 'locale'],
  provide: [],
  apply: setup,
};
