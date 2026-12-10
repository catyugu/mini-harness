import './style.css';
import { Icon } from '@mini-harness/ui-components';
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
        <details className="assistant-reasoning ui-record ui-disclosure">
          <summary>
            <Icon name="chevron" />
            <span className="ui-record-label">{t('reasoning')}</span>
          </summary>
          <p className="ui-record-body">{text}</p>
        </details>
      );
    },
    'reasoning',
  );
  ctx.miniSlots.register('conversation.record', View, { key: 'agent-reasoning:reasoning' });
}

export default { inject: ['miniSlots', 'locale'], apply: setup };
