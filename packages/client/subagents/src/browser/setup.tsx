import './style.css';
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import {
  toolCard,
  toolRecordOwner,
  type ToolView,
} from '@mini-harness/client-conversation/browser/tool-record';
import { registerConfiguration } from './configuration.tsx';
import type { Context } from 'mini-harness/cordis';
import { isRunning, type RunSummary } from '@mini-harness/conversation-execution/stream';
import { Icon, usePopover, type FloatingOptions } from '@mini-harness/ui-components';

function runStatus(run: RunSummary | undefined, waitingForUser: boolean) {
  if (waitingForUser) return 'Waiting for user';
  if (run) return run.state.charAt(0).toUpperCase() + run.state.slice(1);
  return 'Idle';
}

function duration(run: RunSummary, now: number) {
  const seconds = Math.max(
    0,
    Math.floor(((run.finishedAt ? Date.parse(run.finishedAt) : now) - Date.parse(run.createdAt)) / 1000),
  );
  return seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s';
}

function childReceipt({ details }: ToolView) {
  const sessionId = details?.sessionId;
  const runId = details?.runId;
  if (typeof sessionId === 'string' && typeof runId === 'string') return { sessionId, runId };
}

function childToolCard({ miniSessions: sessions, miniSelection: selection }: Context) {
  function Receipt({
    sessionId,
    runId,
    ownerId,
    signal,
  }: {
    sessionId: string;
    runId: string;
    ownerId: string;
    signal: AbortSignal;
  }) {
    const read = () => {
      const child = sessions.find(sessionId);
      return child?.ownerId === ownerId ? child : undefined;
    };
    const child = useSyncExternalStore((listener) => sessions.subscribe(listener, signal), read);
    return (
      <div>
        <span className="subagent-receipt">
          {child
            ? child.title + ' · ' + runStatus(child.run, child.waitingForUser)
            : `Session ${sessionId} · Run ${runId}`}
        </span>
        {child && (
          <button
            type="button"
            className="link-button"
            onClick={() => {
              if (!signal.aborted && read()) selection.selectConversation(sessionId);
            }}
          >
            <Icon name="chevron" /> Open child conversation
          </button>
        )}
      </div>
    );
  }
  return toolCard({
    output(tool, { sessionId, signal }) {
      const receipt = childReceipt(tool);
      if (receipt) return <Receipt {...receipt} ownerId={sessionId} signal={signal} />;
    },
    status: (tool) => (childReceipt(tool) ? 'Accepted' : undefined),
  });
}

const placement: FloatingOptions = {};

function tone(run: RunSummary | undefined, waiting: boolean) {
  if (waiting || run?.state === 'cancelled') return 'warning';
  if (isRunning(run)) return 'info';
  if (run?.state === 'completed') return 'success';
  return run?.state === 'failed' || run?.state === 'interrupted' ? 'danger' : 'neutral';
}

const setup = (ctx: Context) => {
  ctx.inject(['miniSettingsRegistry', 'miniModels'], registerConfiguration);
  const { miniSessions: sessions, miniSelection: selection } = ctx;
  const subscribeSessions = (listener: () => void) => sessions.subscribe(listener, ctx.fiber.signal);
  const subscribeSelection = (listener: () => void) => ctx.on('selection/changed', listener);
  const activeSession = () => selection.activeConversation;

  ctx.miniSlots.register(
    'header.context',
    function Ancestors({ signal }) {
      useSyncExternalStore(subscribeSessions, sessions.get);
      const selected = useSyncExternalStore(subscribeSelection, activeSession);
      const parents = [];
      for (let id = sessions.find(selected)?.ownerId; id; ) {
        const parent = sessions.find(id);
        if (!parent) break;
        parents.unshift(parent);
        id = parent.ownerId;
      }
      if (!parents.length) return null;
      return (
        <nav className="parent-conversations" aria-label="Parent conversations">
          {parents.map(({ id, title }) => (
            <span key={id}>
              <button
                type="button"
                className="link-button"
                title={title}
                onClick={() => {
                  if (!signal.aborted) selection.selectConversation(id);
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
    { key: 'parent-conversations' },
  );

  ctx.miniSlots.register(
    'header.actions',
    function Subagents({ signal }) {
      const entries = useSyncExternalStore(subscribeSessions, sessions.get);
      const selected = useSyncExternalStore(subscribeSelection, activeSession);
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
          <button
            ref={trigger}
            type="button"
            className="link-button ui-disclosure-trigger"
            aria-label="Subagents"
            aria-expanded={false}
            aria-controls="subagentTasks"
            popoverTarget="subagentTasks"
            data-tone={summaryTone}
            title={
              running +
              ' running · ' +
              waiting +
              ' waiting · ' +
              (children.length - running - waiting) +
              ' idle or finished'
            }
          >
            <span>
              {children.length} {children.length === 1 ? 'subagent' : 'subagents'}
            </span>
            <Icon name="chevron" />
          </button>
          <div
            ref={panel}
            id="subagentTasks"
            className="ui-popover subagent-list"
            popover="auto"
            role="region"
            aria-label="Subagents"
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
                aria-label={'Open conversation: ' + title}
                data-child-session={id}
                data-state={waitingForUser ? 'waiting-for-user' : (run?.state ?? 'idle')}
                onClick={() => {
                  if (signal.aborted) return;
                  hide();
                  selection.selectConversation(id);
                }}
              >
                <span
                  className="subagent-dot ui-status-dot"
                  aria-hidden="true"
                  data-tone={tone(run, waitingForUser)}
                />
                <span className="subagent-title ui-truncate">{title}</span>
                <span className="subagent-status ui-meta">{runStatus(run, waitingForUser)}</span>
                <time>{run && duration(run, now)}</time>
                <Icon name="chevron" />
              </button>
            ))}
          </div>
        </div>
      );
    },
    { key: 'subagents' },
  );
  const renderChildTool = childToolCard(ctx);
  for (const name of ['spawn', 'fork']) {
    ctx.miniMessages.registerRecord(toolRecordOwner, name, renderChildTool);
  }
};
export default {
  inject: ['miniSelection', 'miniSessions', 'miniMessages', 'miniSlots'],
  provide: [],
  apply: setup,
};
