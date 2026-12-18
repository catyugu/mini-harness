import { composerSlot } from '@mini-harness/conversation-view/client';
import { approvalRemote } from './index.ts';
import type { Context } from '@mini-harness/cordis';
import { Button, Menu, useListbox } from '@mini-harness/ui-primitives';
import { registerApprovals } from './browser/approval-panel.tsx';
import { setupApprovalData } from './browser/approval-data.ts';
import { approvalModeLabels } from './client.ts';
import { en, zh } from './browser/locale.ts';

function registerControl(ctx: Context) {
  const { mode } = ctx.miniApprovals;

  ctx.miniSlots.inject(composerSlot.name, () =>
    ctx.miniSlots.register(
      {
        name: composerSlot.name,
        id: 'approval',
        order: -100,
        inject: (sessionId) => ({
          hooks: { mode: mode.source(sessionId), draft: mode.draft },
          select: (value: 'standard' | 'automatic') => {
            void mode.set(sessionId, value).catch((error) => ctx.emit('conversation/feedback', error));
          },
        }),
        locale: 'approval',
      },
      function ApprovalModePicker({ scopeId: sessionId, useMode, useDraft, select, t, text }) {
        const stored = useMode((value) => value.data);
        const draft = useDraft((value) => value);
        const selected = sessionId === undefined ? draft : stored;
        const { menu, trigger } = useListbox();
        return (
          <Menu
            {...menu}
            side="top"
            label={t('approval')}
            selectedId={selected ?? ''}
            anchor={
              <Button
                variant="toolbar"
                icon="shield"
                label={
                  t('approval') + ': ' + (selected ? text(approvalModeLabels[selected]) : t('unavailable'))
                }
                disabled={selected === undefined}
                {...trigger}
              />
            }
            items={[
              { id: 'standard', label: text(approvalModeLabels.standard) },
              { id: 'automatic', label: text(approvalModeLabels.automatic) },
            ]}
            onSelect={(value) => select(value as 'standard' | 'automatic')}
          />
        );
      },
    ),
  );
}

export async function setup(ctx: Context) {
  ctx.locale.register('approval', { en, zh });
  await setupApprovalData(ctx);
  ctx.inject(['miniSlots'], registerControl);
  ctx.inject(['miniSlots'], registerApprovals);
}

export default {
  inject: {
    'remote.approval': approvalRemote,
    miniSelection: null,
    miniSessions: null,
    miniProjections: null,
    miniConfig: null,
    miniComposer: null,
    locale: null,
  },
  provide: ['miniApprovals'],
  apply: setup,
};
