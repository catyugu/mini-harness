import type { Context } from 'mini-harness/cordis';
import { disclosurePanel } from '@mini-harness/ui-primitives/disclosure-stack';
import type { ShellApproval } from '../shared/approval.ts';

const labels = { deny: 'Deny', once: 'Allow once', session: 'Allow for session' };

export function approvalPanel(ctx: Context, approval: ShellApproval, signal: AbortSignal) {
  const { miniSelection: selection, miniShellApprovals: approvals, miniPrimitives: primitives } = ctx;
  const body = document.createElement('div');
  body.className = 'approval-content ui-stack';
  const origin = document.createElement('small');
  origin.className = 'ui-meta';
  origin.textContent = approval.interpreter + ' · ' + approval.cwd;
  const message = document.createElement('pre');
  message.className = 'code-block';
  message.textContent = approval.message;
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
  body.append(origin, message, actions);
  return disclosurePanel(approval.title, body);
}
