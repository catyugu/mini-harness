import type { Context } from 'mini-harness/cordis';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';
import type { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { approvalChoices, type ShellApproval } from '../shared/approval.ts';

const labels = { deny: 'Deny', once: 'Allow once', session: 'Allow for session' };

export function mountApprovals(ctx: Context, approvals: RemoteStore<ShellApproval[]>, signal: AbortSignal) {
  const { harnessBrowser: browser, miniPrimitives: primitives } = ctx;
  const list = document.createElement('div');
  list.className = 'shell-approval-list ui-stack';
  const cards = new Map<string, HTMLElement>();
  function createCard(approval: ShellApproval) {
    const card = document.createElement('section');
    card.className = 'approval-card ui-card ui-stack';
    const heading = document.createElement('header');
    heading.className = 'approval-heading';
    const title = document.createElement('strong');
    title.textContent =
      approval.kind === 'terminal' ? 'Interactive terminal' : 'Dangerous command: ' + approval.reason;
    const origin = document.createElement('small');
    origin.className = 'ui-meta';
    origin.textContent = approval.interpreter + ' · ' + approval.cwd;
    heading.append(title, origin);
    const message = document.createElement('pre');
    message.className = 'code-block';
    message.textContent = approval.kind === 'terminal' ? approval.reason : approval.command;
    const actions = document.createElement('div');
    actions.className = 'approval-actions';
    for (const choice of approvalChoices) {
      if (approval.kind === 'terminal' && choice === 'session') continue;
      const action = primitives.button(labels[choice], choice === 'once' ? 'primary' : 'secondary');
      action.onclick = async () => {
        if (browser.session()?.id !== approval.sessionId) return;
        for (const item of actions.querySelectorAll('button')) item.disabled = true;
        try {
          await browserRequest(ctx, '/shell/approvals', {
            ...payload('POST', { id: approval.id, choice }),
            signal,
          });
          await approvals.refresh();
        } catch (error) {
          if (!signal.aborted) browser.report(error instanceof Error ? error : new Error(String(error)));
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
    const session = browser.session();
    const pending = approvals.get().filter(({ sessionId }) => sessionId === session?.id);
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
  browser.onConversationChange(render, signal);
  render();
  return list;
}
