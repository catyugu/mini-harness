import type { Context } from 'mini-harness/cordis';
import { mountApprovals } from './approval-panel.ts';
import { iconButton } from '@mini-harness/ui-primitives/primitives';

function registerClearCommands(ctx: Context) {
  const { miniSelection: selection, miniShellApprovals: approvals } = ctx;
  ctx.effect(() =>
    ctx.miniSlots.register('conversation.composer', (signal) => {
      const clear = iconButton('Revoke Shell approvals', 'shield');
      const render = () => {
        clear.hidden = !selection.activeConversation;
      };
      selection.subscribe(render, signal);
      render();
      clear.onclick = async () => {
        const id = selection.activeConversation;
        const visit = selection.signal;
        if (!id) return;
        clear.disabled = true;
        try {
          await approvals.revoke(id);
          if (!signal.aborted && !visit.aborted)
            ctx.emit('conversation/feedback', 'Shell approvals revoked.');
        } catch (error) {
          if (!signal.aborted && !visit.aborted) ctx.emit('conversation/feedback', error);
        } finally {
          clear.disabled = false;
        }
      };
      return clear;
    }),
  );
}

export function registerApprovals(ctx: Context) {
  ctx.effect(() =>
    ctx.miniSlots.register('conversation.composer-header', (signal) => mountApprovals(ctx, signal)),
  );
  registerClearCommands(ctx);
}
