import './style.css';
import { useSyncExternalStore } from 'react';
import type { Context } from 'mini-harness/cordis';
import { ChoicePicker, Icon } from '@mini-harness/ui-components';
import { approvalView } from './approval-panel.tsx';
import { setupApprovalData } from './approval-data.ts';
import { options } from './mode-options.ts';

function registerControl(ctx: Context) {
  const { mode } = ctx.miniApprovals;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const subscribe = (listener: () => void) =>
    ctx.on('conversation/mode-changed', (endpoint) => {
      if (endpoint === 'approval-mode') listener();
    });
  ctx.miniSlots.register(
    'conversation.composer',
    function ApprovalModePicker({ signal }) {
      const selected = useSyncExternalStore(subscribe, mode.get);
      return (
        <ChoicePicker
          label="Approval"
          value={selected}
          choices={options}
          signal={signal}
          triggerContent={<Icon name="shield" />}
          onSelect={(value) => {
            if (value !== mode.get()) void mode.set(value).catch(report);
          }}
        />
      );
    },
    { key: 'approval', order: -100 },
  );
}

export function registerApprovals(ctx: Context) {
  const { miniSelection: selection, miniApprovals: approvals } = ctx;
  const View = approvalView(ctx);
  let remove: (() => void) | undefined;
  const render = () => {
    const pending = approvals.get().some(({ sessionId }) => sessionId === selection.activeConversation);
    if (pending && !remove) {
      remove = ctx.miniSlots.register('conversation.composer-view', View, {
        key: 'composer',
        priority: 1,
      });
    } else if (!pending && remove) {
      remove();
      remove = undefined;
    }
  };
  ctx.on('selection/changed', render);
  approvals.subscribe(render, ctx.fiber.signal);
  ctx.effect(() => () => remove?.());
  render();
}

export default {
  inject: ['miniSelection', 'miniProjections', 'miniApprovalDefaults'],
  provide: ['miniApprovals'],
  async apply(ctx: Context) {
    await setupApprovalData(ctx);
    ctx.inject(['miniSlots'], registerControl);
    ctx.inject(['miniSlots', 'miniRunProjection'], registerApprovals);
  },
};
