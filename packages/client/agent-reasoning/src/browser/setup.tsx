import './style.css';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { RecordViewProps } from '@mini-harness/client-conversation/browser/history-api';
import { en, zh } from './locale.ts';

function setup(ctx: Context) {
  ctx.locale.register('reasoning', { en, zh });
  const { miniSlots: slots } = ctx;
  const Content = slots.factory('conversation.chat.reasoning.content');
  slots.register(
    'conversation.record',
    slots.bind(
      (_owner: Observable<RecordViewProps>) => ({ Content }),
      ({ record, sessionId, Content, t }) => (
        <Content title={t('reasoning')} record={record} sessionId={sessionId} />
      ),
      'reasoning',
    ),
    { key: 'agent-reasoning:reasoning', metadata: { placement: 'turn' } },
  );
  slots.register(
    'conversation.chat.reasoning.body',
    ({ record }) => {
      const text = Array.isArray(record.content)
        ? record.content
            .flatMap((part) => (part.type === 'thinking' && !part.redacted ? [part.thinking] : []))
            .join('\n')
        : (record.streams?.text ?? '');
      return <p className="ui-record-body">{text}</p>;
    },
    {},
  );
}
export default { inject: ['miniSlots', 'locale'], apply: setup };
