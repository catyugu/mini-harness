import './style.css';
import { useEffect, useId, useState } from 'react';
import type { ToolView, ToolViewProps } from '@mini-harness/client-conversation/browser/tool-view';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';
import { registerConfiguration } from './configuration.tsx';
import type { Context } from 'mini-harness/cordis';
import { isRunning, type RunSummary } from '@mini-harness/conversation/stream';
import { Icon, usePopover, type FloatingOptions } from '@mini-harness/ui-components';

function runStatus(run: RunSummary | undefined, waitingForUser: boolean, t: TranslateNS<'subagents'>) {
  return t(waitingForUser ? 'waiting' : (run?.state ?? 'idle'));
}

function duration(run: RunSummary, now: number, t: TranslateNS<'subagents'>) {
  const seconds = Math.max(
    0,
    Math.floor(((run.finishedAt ? Date.parse(run.finishedAt) : now) - Date.parse(run.createdAt)) / 1000),
  );
  if (seconds < 60) return t('seconds', { count: seconds });
  return t('minutesSeconds', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
}

function childReceipt({ details }: ToolView) {
  const sessionId = details?.sessionId;
  const runId = details?.runId;
  if (typeof sessionId === 'string' && typeof runId === 'string') return { sessionId, runId };
}

function childToolCard(ctx: Context) {
  const { miniSessions: sessions, miniSelection: selection, miniSlots: slots } = ctx;
  const Output = slots.bind(
    (owner: Observable<ToolViewProps>, signal) => ({
      hooks: { sessions },
      open() {
        const { tool, sessionId } = owner.getSnapshot();
        const receipt = childReceipt(tool);
        if (!signal.aborted && receipt && sessions.find(receipt.sessionId)?.ownerId === sessionId)
          selection.selectConversation(receipt.sessionId);
      },
    }),
    function Receipt({ tool, sessionId, useSessions, open, t }) {
      const receipt = childReceipt(tool);
      const child = useSessions((entries) =>
        entries.find((item) => item.id === receipt?.sessionId && item.ownerId === sessionId),
      );
      if (!receipt) {
        const content = tool.content?.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
        return content && <pre className="code-block">{content}</pre>;
      }
      let label = t('receipt', receipt);
      if (child) label = child.title + ' · ' + runStatus(child.run, child.waitingForUser, t);
      return (
        <div className="subagent-receipt">
          <span>{label}</span>
          {child && (
            <button type="button" className="link-button" onClick={open}>
              <Icon name="chevron" />
              {t('openChild')}
            </button>
          )}
        </div>
      );
    },
    'subagents',
  );
  const Status = slots.bind(
    (_owner: Observable<ToolViewProps>) => ({}),
    ({ tool, t, text }) => {
      if (childReceipt(tool)) return <>{text({ en: en.accepted, zh: zh.accepted })}</>;
      return <>{t(tool.state)}</>;
    },
    'tools',
  );
  return slots.factory('tool.call.card', { output: Output, status: Status });
}

const placement: FloatingOptions = {};

function tone(run: RunSummary | undefined, waiting: boolean) {
  if (waiting || run?.state === 'cancelled') return 'warning';
  if (isRunning(run)) return 'info';
  if (run?.state === 'completed') return 'success';
  return run?.state === 'failed' || run?.state === 'interrupted' ? 'danger' : 'neutral';
}

const setup = (ctx: Context) => {
  ctx.locale.register('subagents', { en, zh });
  ctx.inject(['miniConfig', 'miniModels'], registerConfiguration);
  const { miniSessions: sessions, miniSelection: selection } = ctx;
  const hooks = { sessions };
  const select = (id: string) => selection.selectConversation(id);
  const Ancestors = ctx.miniSlots.bind(
    (_owner: Observable<SlotViewProps<'session'>>) => ({ hooks, select }),
    function Ancestors({ signal, scope, useSessions, select, t }) {
      const entries = useSessions((value) => value);
      const find = (id: string | undefined) => entries.find((item) => item.id === id);
      const parents = [];
      for (let id = find(scope.sessionId)?.ownerId; id; ) {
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
              <button
                type="button"
                className="link-button"
                title={title}
                onClick={() => {
                  if (!signal.aborted) select(id);
                }}
              >
                {title}
              </button>
              <Icon name="chevron" />
            </span>
          ))}
        </nav>
      );
    },
    'subagents',
  );
  ctx.miniSlots.register('conversation.session.header.lineage', Ancestors, {});

  const View = ctx.miniSlots.bind(
    (_owner: Observable<SlotViewProps<'session'>>) => ({ hooks, select }),
    function Subagents({ signal, scope, useSessions, select, t }) {
      const entries = useSessions((value) => value);
      const children = entries.filter(({ ownerId }) => ownerId === scope.sessionId);
      const panelId = useId();
      const waiting = children.filter(({ waitingForUser }) => waitingForUser).length;
      const running = children.filter(({ run, waitingForUser }) => !waitingForUser && isRunning(run)).length;
      let summaryTone = 'neutral';
      if (waiting) summaryTone = 'warning';
      else if (running) summaryTone = 'info';
      const { trigger, panel, hide } = usePopover(signal, placement);
      const [open, setOpen] = useState(false);
      const [now, setNow] = useState(Date.now);
      useEffect(() => {
        if (!open) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
      }, [open]);
      return (
        <div className="subagent-tasks" hidden={!children.length}>
          <button
            ref={trigger}
            type="button"
            className="link-button ui-disclosure-trigger"
            aria-label={t('subagents')}
            aria-expanded={false}
            aria-controls={panelId}
            popoverTarget={panelId}
            data-tone={summaryTone}
            title={t('summary', { running, waiting, finished: children.length - running - waiting })}
          >
            <span>{t('count', { count: children.length })}</span>
            <Icon name="chevron" />
          </button>
          <div
            ref={panel}
            id={panelId}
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
                <span
                  className="subagent-dot ui-status-dot"
                  aria-hidden="true"
                  data-tone={tone(run, waitingForUser)}
                />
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
  ctx.miniSlots.register('conversation.session.header.actions', View, { id: 'subagents' });
  const renderChildTool = childToolCard(ctx);
  for (const [key, title] of [
    ['spawn', { en: 'Start subagent', zh: '启动子智能体' }],
    ['fork', { en: 'Fork subagent', zh: '派生子智能体' }],
  ] as const)
    ctx.miniSlots.register('tool.call.toolview', renderChildTool, { key, metadata: { title } });
};
export default {
  inject: ['miniSelection', 'miniSessions', 'miniSlots', 'locale'],
  provide: [],
  apply: setup,
};
