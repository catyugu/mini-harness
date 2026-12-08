import { onView } from '@mini-harness/ui-runtime/view-events';
import { button, iconButton } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { approvalChoices, type PendingApproval } from '../shared/approval.ts';

import { isRunning } from '@mini-harness/conversation-execution/stream';

const choiceLabels = {
  deny: 'Deny',
  once: 'Allow once',
  session: 'Allow for session and forks',
};

export function mountApprovals(ctx: Context, signal: AbortSignal) {
  const { miniSelection: selection, miniApprovals: approvals } = ctx;
  const runs = ctx.miniRunProjection;
  const panel = document.createElement('section');
  panel.className = 'approval-composer ui-stack';
  const list = document.createElement('div');
  const stop = iconButton('Stop response', 'stop');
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
  list.className = 'approval-list ui-stack';
  const cards = new Map<string, HTMLElement>();
  function createCard(approval: PendingApproval) {
    const card = document.createElement('section');
    card.className = 'approval-card ui-card ui-stack';
    const heading = document.createElement('header');
    heading.className = 'approval-heading';
    const title = document.createElement('strong');
    title.textContent = approval.title;
    const origin = document.createElement('small');
    origin.className = 'ui-meta';
    origin.textContent = approval.source;
    heading.append(title, origin);
    const message = document.createElement('pre');
    message.className = 'code-block';
    message.textContent = approval.message;
    const actions = document.createElement('div');
    actions.className = 'approval-actions';
    for (const choice of approvalChoices) {
      const action = button(choiceLabels[choice], choice === 'once' ? 'primary' : 'secondary');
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
  onView(ctx, signal, 'selection/changed', render);
  render();
  return panel;
}
