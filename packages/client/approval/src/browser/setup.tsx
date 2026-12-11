import './style.css';
import type { Context } from 'mini-harness/cordis';
import { Select, Icon } from '@mini-harness/ui-components';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import {
  composerIdentity,
  type ComposerViewProps,
} from '@mini-harness/client-conversation/browser/composer-api';
import { registerApprovals } from './approval-panel.tsx';
import { setupApprovalData } from './approval-data.ts';
import { en, zh } from './locale.ts';

function registerControl(ctx: Context) {
  const { mode } = ctx.miniApprovals;
  const View = ctx.miniSlots.bind(
    (owner: Observable<ComposerViewProps>, signal) => ({
      hooks: { mode },
      select: (value: 'standard' | 'automatic') => {
        const { scope, workspaceId } = owner.getSnapshot();
        const identity = composerIdentity(scope, workspaceId);
        if (value !== mode.getSnapshot())
          void mode.set(value).catch((error) => {
            if (!signal.aborted) ctx.emit('conversation/feedback', error, identity);
          });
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
  inject: ['miniSessions', 'miniSelection', 'miniProjections', 'miniConfig', 'locale'],
  provide: ['miniApprovals'],
  async apply(ctx: Context) {
    ctx.locale.register('approval', { en, zh });
    await setupApprovalData(ctx);
    ctx.inject(['miniSlots'], registerControl);
    ctx.inject(['miniSlots', 'miniSessions'], registerApprovals);
  },
};
