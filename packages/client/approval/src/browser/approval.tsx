import { approvalRemote } from '@mini-harness/approval';
import type { Context } from '@catyugu/mini-harness/cordis';
import type {} from '@mini-harness/conversation/client';
import { useState } from 'react';
import { Button, Menu } from '@mini-harness/ui-primitives';
import { registerApprovals } from './approval-panel.tsx';
import { setupApprovalData } from './approval-data.ts';
import { en, zh } from './locale.ts';

function registerControl(ctx: Context) {
  const { mode } = ctx.miniApprovals;

  ctx.miniSlots.inject('conversation.composer', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.composer',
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
      function ApprovalModePicker({ sessionId, useMode, useDraft, select, t }) {
        const stored = useMode((value) => value.data);
        const draft = useDraft((value) => value);
        const selected = sessionId === undefined ? draft : stored;
        const [open, setOpen] = useState(false);
        return (
          <Menu
            open={open}
            onClose={() => setOpen(false)}
            autoFocus
            role="listbox"
            side="top"
            label={t('approval')}
            selectedId={selected ?? ''}
            anchor={
              <Button
                variant="toolbar"
                icon="shield"
                label={t('approval') + ': ' + t(selected ?? 'unavailable')}
                disabled={selected === undefined}
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    setOpen(true);
                  }
                }}
              />
            }
            items={[
              { id: 'standard', label: t('standard') },
              { id: 'automatic', label: t('automatic') },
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
