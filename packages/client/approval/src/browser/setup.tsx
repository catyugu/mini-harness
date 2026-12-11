import './style.css';
import type { Context } from 'mini-harness/cordis';
import { ChoicePicker, Icon } from '@mini-harness/ui-components';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { approvalView } from './approval-panel.tsx';
import { setupApprovalData } from './approval-data.ts';
import { en, zh } from './locale.ts';

function registerControl(ctx: Context) {
  const { mode } = ctx.miniApprovals;
  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: { mode },
      select: (value: 'standard' | 'automatic') => {
        if (value !== mode.getSnapshot())
          void mode.set(value).catch((error) => ctx.emit('conversation/feedback', error));
      },
    }),
    function ApprovalModePicker({ signal, useMode, select, t }) {
      const selected = useMode((value) => value);
      return (
        <ChoicePicker
          label={t('approval')}
          value={selected}
          signal={signal}
          triggerContent={<Icon name="shield" />}
          choices={[
            { value: 'standard', label: t('standard') },
            { value: 'automatic', label: t('automatic') },
          ]}
          onSelect={select}
        />
      );
    },
    'approval',
  );
  ctx.miniSlots.register('conversation.composer', View, { key: 'approval', order: -100 });
}

function registerApprovals(ctx: Context) {
  const { miniSelection: selection, miniApprovals: approvals } = ctx;
  const View = approvalView(ctx);
  let remove: (() => void) | undefined;
  const render = () => {
    const pending = approvals
      .getSnapshot()
      .approvals.some(({ sessionId }) => sessionId === selection.activeConversation);
    if (pending && !remove)
      remove = ctx.miniSlots.register('conversation.composer-view', View, { key: 'composer', priority: 1 });
    else if (!pending && remove) {
      remove();
      remove = undefined;
    }
  };
  ctx.on('selection/changed', render);
  ctx.effect(() => approvals.subscribe(render));
  ctx.effect(() => () => remove?.());
  render();
}
export default {
  inject: ['miniSelection', 'miniSessions', 'miniProjections', 'miniConfig', 'locale'],
  provide: ['miniApprovals'],
  async apply(ctx: Context) {
    ctx.locale.register('approval', { en, zh });
    await setupApprovalData(ctx);
    ctx.inject(['miniSlots'], registerControl);
    ctx.inject(['miniSlots', 'miniSessions'], registerApprovals);
  },
};
