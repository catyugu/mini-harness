import './style.css';
import type { Context } from 'mini-harness/cordis';
import { Select, Icon } from '@mini-harness/ui-components';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { registerApprovals } from './approval-panel.tsx';
import { setupApprovalData } from './approval-data.ts';
import { en, zh } from './locale.ts';

function registerControl(ctx: Context) {
  const { mode } = ctx.miniApprovals;
  const View = ctx.miniSlots.bind(
    (_owner: Observable<SlotViewProps<'session-maybe'>>) => ({
      hooks: { mode },
      select: (value: 'standard' | 'automatic') => {
        if (value !== mode.getSnapshot())
          void mode.set(value).catch((error) => ctx.emit('conversation/feedback', error));
      },
    }),
    function ApprovalModePicker({ signal, useMode, select, t }) {
      const selected = useMode((value) => value);
      if (selected === undefined) return null;
      return (
        <Select
          label={t('approval')}
          value={selected}
          signal={signal}
          options={[
            { value: 'standard', label: t('standard') },
            { value: 'automatic', label: t('automatic') },
          ]}
          onChange={select}
          variant="quiet"
        >
          <Icon name="shield" />
        </Select>
      );
    },
    'approval',
  );
  ctx.miniSlots.register('conversation.input.left', View, { id: 'approval', order: -100 });
}

export default {
  inject: ['miniSessions', 'miniProjections', 'miniConfig', 'locale'],
  provide: ['miniApprovals'],
  async apply(ctx: Context) {
    ctx.locale.register('approval', { en, zh });
    await setupApprovalData(ctx);
    ctx.inject(['miniSlots'], registerControl);
    ctx.inject(['miniSlots', 'miniSessions'], registerApprovals);
  },
};
