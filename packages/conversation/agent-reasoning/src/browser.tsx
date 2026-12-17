import { useEffect, useEffectEvent, useState } from 'react';
import type { RecordViewProps } from '@mini-harness/conversation-view/client';
import type { PropsLocale } from '@mini-harness/ui-slots';
import css from './browser/style.module.css';
import { DisclosureRow } from '@mini-harness/ui-primitives';
import type { Context } from '@mini-harness/cordis';
import { en, zh } from './browser/locale.ts';

function summarize(text: string, running: boolean) {
  text = text.trim();
  if (text.length <= 512) return text;
  if (running) {
    const tail = text.slice(-513);
    const boundary = tail.search(/\s/);
    if (boundary >= 0) return tail.slice(boundary + 1);
  }
  return text.slice(0, 511) + '…';
}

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
        const running = record.content === undefined;
        const hasText = /\S/.test(text);
        const [preview, setPreview] = useState('');
        const updatePreview = useEffectEvent(() => setPreview(summarize(text, true)));
        useEffect(() => {
          if (!running || !hasText) return;
          updatePreview();
          const timer = setInterval(() => updatePreview(), 1000);
          return () => clearInterval(timer);
        }, [running, hasText]);
        return (
          <DisclosureRow
            data-reasoning
            className={css['assistant-reasoning']!}
            open={open}
            onToggle={() => setOpen(!open)}
            title={t('reasoning')}
            running={running}
            collapsedContent={(running ? preview : summarize(text, false)) || undefined}
          >
            <p>{text}</p>
          </DisclosureRow>
        );
      },
    ),
  );
}

export default { inject: ['miniSlots', 'locale'], apply: setup };
