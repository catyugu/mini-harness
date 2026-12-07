import type { Context } from 'mini-harness/cordis';
import type { ShellApproval } from '../shared/approval.ts';

import { isRunning } from '@mini-harness/conversation-execution/stream';

const en = {
  deny: 'Deny',
  once: 'Allow once',
  session: 'Allow for session and forks',
  stop: 'Stop response',
};
const zh = { deny: '拒绝', once: '仅允许一次', session: '允许此会话及其分支', stop: '停止响应' };

export function mountApprovals(ctx: Context, signal: AbortSignal) {
  const { miniSelection: selection, miniShellApprovals: approvals, miniPrimitives: primitives } = ctx;
  const labels = /^zh\b/i.test(document.documentElement.lang) || /^zh\b/i.test(navigator.language) ? zh : en;
  const localized = labels === zh;
  const runs = ctx.miniRunProjection;
  const panel = document.createElement('section');
  panel.className = 'shell-approval-composer ui-stack';
  const list = document.createElement('div');
  const stop = primitives.iconButton(labels.stop, 'stop');
  const footer = document.createElement('div');
  footer.className = 'ui-row approval-actions';
  footer.append(stop);
  panel.append(list, footer);
  stop.onclick = () => void runs.cancel().catch((error) => ctx.emit('conversation/feedback', error));
  const renderStop = () => {
    const state = runs.get();
    stop.hidden = !isRunning(state.run);
    stop.disabled = state.status === 'cancelling';
    footer.hidden = stop.hidden;
  };
  runs.subscribe(['run', 'status'], renderStop, signal);
  renderStop();
  list.className = 'shell-approval-list ui-stack';
  const cards = new Map<string, HTMLElement>();
  function createCard(approval: ShellApproval) {
    const card = document.createElement('section');
    card.className = 'approval-card ui-card ui-stack';
    const heading = document.createElement('header');
    heading.className = 'approval-heading';
    const title = document.createElement('strong');
    title.textContent = localized
      ? approval.kind === 'terminal'
        ? '交互式终端'
        : '危险命令'
      : approval.title;
    if (localized && approval.kind === 'command') title.title = approval.title;
    const origin = document.createElement('small');
    origin.className = 'ui-meta';
    origin.textContent = approval.interpreter + ' · ' + approval.cwd;
    heading.append(title, origin);
    const message = document.createElement('pre');
    message.className = 'code-block';
    message.textContent =
      localized && approval.kind === 'terminal'
        ? '允许执行交互式程序？会话授权适用于此会话及其分支中待审批和以后创建的终端。'
        : approval.message;
    const actions = document.createElement('div');
    actions.className = 'approval-actions';
    for (const choice of approval.choices) {
      const action = primitives.button(labels[choice], choice === 'once' ? 'primary' : 'secondary');
      action.onclick = async () => {
        if (selection.activeConversation !== approval.sessionId) return;
        for (const item of actions.querySelectorAll('button')) item.disabled = true;
        try {
          await approvals.decide(approval.id, choice);
        } catch (error) {
          if (!signal.aborted && selection.activeConversation === approval.sessionId)
            ctx.emit('conversation/feedback', error);
        } finally {
          for (const item of actions.querySelectorAll('button')) item.disabled = false;
        }
      };
      actions.append(action);
    }
    card.append(heading, message, actions);
    return card;
  }
  function render() {
    const pending = approvals.get().filter(({ sessionId }) => sessionId === selection.activeConversation);
    const ids = new Set(pending.map(({ id }) => id));
    for (const [id, card] of cards) {
      if (ids.has(id)) continue;
      card.remove();
      cards.delete(id);
    }
    for (const approval of pending) {
      if (cards.has(approval.id)) continue;
      const card = createCard(approval);
      cards.set(approval.id, card);
      list.append(card);
    }
    list.hidden = cards.size === 0;
  }
  approvals.subscribe(render, signal);
  selection.subscribe(render, signal);
  render();
  return panel;
}
