import type { RecordRenderer } from '@mini-harness/conversation/browser/history-api';
import type { ConversationBrowserPort } from '@mini-harness/conversation/browser/navigation-api';
import { toolCard, toolRecordOwner, type ToolView } from '@mini-harness/conversation/browser/tool-record';
import { registerConfiguration } from './configuration.ts';
import type { Context } from 'mini-harness/cordis';
import { isRunning, type RunSummary } from '@mini-harness/conversation-execution/stream';
import { icon } from '@mini-harness/ui-primitives/icons';
import { bindPopover, fromMarkup, required } from '@mini-harness/ui-primitives/primitives';

function runStatus(run: RunSummary | undefined, waitingForUser: boolean) {
  return waitingForUser ? 'Waiting for user' : run ? run.state[0].toUpperCase() + run.state.slice(1) : 'Idle';
}

function duration(run: RunSummary) {
  const seconds = Math.max(
    0,
    Math.floor((Date.parse(run.finishedAt ?? new Date().toISOString()) - Date.parse(run.createdAt)) / 1000),
  );
  return seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s';
}

function childReceipt({ details }: ToolView) {
  const sessionId = details?.sessionId;
  const runId = details?.runId;
  if (typeof sessionId === 'string' && typeof runId === 'string') return { sessionId, runId };
}

function childToolCard(services: ConversationBrowserPort): RecordRenderer {
  return (record, context) =>
    toolCard({
      output: (tool, lifetime) => {
        const receipt = childReceipt(tool);
        if (!receipt) return;
        const output = document.createElement('div');
        const text = document.createElement('span');
        text.className = 'subagent-receipt';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'link-button';
        button.append(icon('chevron'), document.createTextNode(' Open child conversation'));
        const ownedChild = () => {
          const child = services.session(receipt.sessionId);
          return child?.ownerId === context.sessionId ? child : undefined;
        };
        button.onclick = () => {
          if (ownedChild()) services.openConversation(receipt.sessionId);
        };
        const update = () => {
          const child = ownedChild();
          text.textContent = child
            ? child.title + ' · ' + runStatus(child.run, child.waitingForUser)
            : `Session ${receipt.sessionId} · Run ${receipt.runId}`;
          button.hidden = !child;
        };
        output.append(text, button);
        services.onConversationChange(update, lifetime);
        update();
        return output;
      },
      status: (tool) => {
        if (!childReceipt(tool)) return;
        const node = document.createElement('span');
        node.textContent = 'Accepted';
        return node;
      },
    })(record, context);
}

const setup = (ctx: Context) => {
  ctx.inject(['miniSettingsRegistry', 'miniModels'], registerConfiguration);
  const signal = ctx.fiber.signal;
  const services = ctx.harnessBrowser;
  const trail = document.createElement('nav');
  trail.className = 'parent-conversations';
  trail.setAttribute('aria-label', 'Parent conversations');
  const container = fromMarkup(`<div class="subagent-tasks" hidden>
    <button type="button" class="link-button ui-disclosure-trigger" aria-label="Subagents" aria-expanded="false" aria-controls="subagentTasks" popovertarget="subagentTasks"><span></span></button>
    <div id="subagentTasks" class="ui-popover subagent-list" popover="auto" role="region" aria-label="Subagents"></div>
  </div>`);
  const toggle = required(container.querySelector<HTMLButtonElement>('button'));
  const count = required(toggle.querySelector('span'));
  toggle.append(icon('chevron'));
  const panel = required(container.querySelector<HTMLElement>('#subagentTasks'));
  bindPopover(toggle, panel, signal);
  let active: string | undefined;
  let clocks: { time: HTMLTimeElement; run: RunSummary }[] = [];

  const tick = () => {
    for (const { time, run } of clocks) time.textContent = duration(run);
  };
  function render() {
    const session = services.session();
    const ownerId = session?.id;
    if (active !== ownerId && panel.matches(':popover-open')) panel.hidePopover();
    active = ownerId;
    const parents = [];
    for (let id = session?.ownerId; id; ) {
      const parent = services.session(id);
      if (!parent) break;
      parents.unshift(parent);
      id = parent.ownerId;
    }
    trail.hidden = !parents.length;
    trail.replaceChildren(
      ...parents.map(({ id, title }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'link-button';
        button.title = title;
        button.textContent = title;
        button.onclick = () => services.openConversation(id);
        const step = document.createElement('span');
        step.append(button, icon('chevron'));
        return step;
      }),
    );

    const children = ownerId ? ctx.miniSessions.get().filter((child) => child.ownerId === ownerId) : [];
    const waiting = children.filter(({ waitingForUser }) => waitingForUser).length;
    const running = children.filter(({ run, waitingForUser }) => !waitingForUser && isRunning(run)).length;
    count.textContent = children.length + (children.length === 1 ? ' subagent' : ' subagents');
    toggle.dataset.tone = waiting ? 'warning' : running ? 'info' : 'neutral';
    toggle.title =
      running +
      ' running · ' +
      waiting +
      ' waiting · ' +
      (children.length - running - waiting) +
      ' idle or finished';
    container.hidden = !children.length;
    if (container.hidden && panel.matches(':popover-open')) panel.hidePopover();
    clocks = [];
    const focused = (document.activeElement as HTMLElement | null)?.dataset.childSession;
    panel.replaceChildren(
      ...children.map(({ id, title, run, waitingForUser }) => {
        const row = fromMarkup<HTMLButtonElement>(`<button type="button" class="subagent-row">
          <span class="subagent-dot ui-status-dot" aria-hidden="true"></span><span class="subagent-title ui-truncate"></span>
          <span class="subagent-status ui-meta"></span><time></time>
        </button>`);
        row.dataset.childSession = id;
        row.dataset.state = waitingForUser ? 'waiting-for-user' : (run?.state ?? 'idle');
        const dot = required(row.querySelector<HTMLElement>('.subagent-dot'));
        dot.dataset.tone = waitingForUser
          ? 'warning'
          : run?.state === 'running' || run?.state === 'queued'
            ? 'info'
            : run?.state === 'completed'
              ? 'success'
              : run?.state === 'failed' || run?.state === 'interrupted'
                ? 'danger'
                : run?.state === 'cancelled'
                  ? 'warning'
                  : 'neutral';
        row.setAttribute('aria-label', 'Open conversation: ' + title);
        row.title = title;
        required(row.querySelector('.subagent-title')).textContent = title;
        required(row.querySelector('.subagent-status')).textContent = runStatus(run, waitingForUser);
        if (run) {
          const time = required(row.querySelector('time'));
          time.textContent = duration(run);
          clocks.push({ time, run });
        }
        row.append(icon('chevron'));
        row.onclick = () => {
          panel.hidePopover();
          services.openConversation(id);
        };
        return row;
      }),
    );
    if (focused) panel.querySelector<HTMLElement>('[data-child-session="' + focused + '"]')?.focus();
  }

  ctx.effect(() => ctx.miniSlots.register('header.context', trail));
  ctx.effect(() => ctx.miniSlots.register('header.actions', container));
  services.onConversationChange(render, signal);
  render();
  const timer = setInterval(() => {
    if (panel.matches(':popover-open')) tick();
  }, 1000);
  ctx.effect(() => () => clearInterval(timer));
  const renderChildTool = childToolCard(services);
  for (const name of ['spawn', 'fork']) {
    ctx.effect(() => ctx.miniMessages.registerRecord(toolRecordOwner, name, renderChildTool));
  }
};
export default {
  inject: ['harnessBrowser', 'miniSessions', 'miniMessages', 'miniSlots'],
  provide: [],
  apply: setup,
};
