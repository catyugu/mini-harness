import type { Context } from 'mini-harness/cordis';
import { approvalPanel } from './approval-panel.ts';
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
  const { miniSelection: selection, miniShellApprovals: approvals, miniSlots: slots } = ctx;
  const signal = ctx.fiber.signal;
  const panels = new Map<string, () => void>();
  function render() {
    const pending = approvals.get().filter(({ sessionId }) => sessionId === selection.activeConversation);
    const ids = new Set(pending.map(({ id }) => id));
    for (const [id, remove] of panels) {
      if (ids.has(id)) continue;
      remove();
      panels.delete(id);
    }
    for (const approval of pending) {
      if (panels.has(approval.id)) continue;
      panels.set(
        approval.id,
        slots.register(
          'conversation.composer-panels',
          (panelSignal) => approvalPanel(ctx, approval, panelSignal),
          { order: -10 },
        ),
      );
    }
  }
  ctx.effect(() => () => {
    for (const remove of panels.values()) remove();
    panels.clear();
  });
  approvals.subscribe(render, signal);
  selection.subscribe(render, signal);
  render();
  registerClearCommands(ctx);
}
