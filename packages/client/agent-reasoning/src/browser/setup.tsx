import './style.css';
import { DisclosureRow } from '@mini-harness/ui-primitives';
import type { Context } from 'mini-harness/cordis';
import type { RecordViewProps } from '@mini-harness/client-conversation/browser/history-api';
import { en, zh } from './locale.ts';

function setup(ctx: Context) {
  ctx.locale.register('reasoning', { en, zh });
  const View = ctx.miniSlots.bind(
    (_owner: RecordViewProps) => ({}),
    function Reasoning({ record, t }) {
      const text = Array.isArray(record.content)
        ? record.content
            .flatMap((part) => (part.type === 'thinking' && !part.redacted ? [part.thinking] : []))
            .join('\n')
        : (record.streams?.text ?? '');
      return (
        <DisclosureRow className="assistant-reasoning ui-record" title={t('reasoning')}>
          <p className="ui-record-body">{text}</p>
        </DisclosureRow>
      );
    },
    'reasoning',
  );
  ctx.miniSlots.register('conversation.record', View, { key: 'agent-reasoning:reasoning' });
}

export default { inject: ['miniSlots', 'locale'], apply: setup };
