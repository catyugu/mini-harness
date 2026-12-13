import { useState } from 'react';
import type { RecordViewProps } from '@mini-harness/conversation/client';
import type { PropsLocale } from '@mini-harness/ui-slots';
import css from './style.module.css';
import { DisclosureRow } from '@mini-harness/ui-primitives';
import type { Context } from '@mini-harness/cordis';
import { en, zh } from './locale.ts';

function setup(ctx: Context) {
  ctx.locale.register('reasoning', { en, zh });

  ctx.miniSlots.inject('conversation.record', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.record',
        key: 'agent-reasoning:reasoning',
        inject: () => ({}),
        locale: 'reasoning',
      },
      function Reasoning({ record, t }: RecordViewProps & PropsLocale<'reasoning'>) {
        const [open, setOpen] = useState(false);
        const text = Array.isArray(record.content)
          ? record.content
              .flatMap((part) => (part.type === 'thinking' && !part.redacted ? [part.thinking] : []))
              .join('\n')
          : (record.streams?.text ?? '');
        return (
          <DisclosureRow
            data-reasoning
            className={css['assistant-reasoning']!}
            open={open}
            onToggle={() => setOpen(!open)}
            title={t('reasoning')}
          >
            <p>{text}</p>
          </DisclosureRow>
        );
      },
    ),
  );
}

export default { inject: ['miniSlots', 'locale'], apply: setup };
