import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { DisclosureRow } from '@mini-harness/ui-components';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { RecordViewProps } from '@mini-harness/client-conversation/browser/history-api';
import { en, zh } from './locale.ts';

function setup(ctx: Context) {
  ctx.locale.register('reasoning', { en, zh });
  const { miniSlots: slots } = ctx;
  const Content = slots.factory('conversation.chat.reasoning.content');
  slots.register(
    'conversation.record',
    slots.bind(
      (_owner: Observable<RecordViewProps>) => ({}),
      'reasoning',
    )(function ReasoningRecord({ record, t }) {
      const rawSource = Array.isArray(record.content)
        ? record.content
            .flatMap((part) => (part.type === 'thinking' && !part.redacted ? [part.thinking] : []))
            .join('\n')
        : (record.streams?.text ?? '');
      return (
        <DisclosureRow className="assistant-reasoning ui-record" title={t('reasoning')}>
          <Slot
            name="conversation.chat.reasoning.body"
            owner={{ rawSource, source: rawSource, running: !Array.isArray(record.content) }}
          />
        </DisclosureRow>
      );
    }),
    {
      key: 'agent-reasoning:reasoning',
      metadata: { placement: 'turn' },
      children: { 'conversation.chat.reasoning.body': { kind: 'single', scope: 'session' } },
    },
  );
  slots.register(
    'conversation.chat.reasoning.body',
    function ReasoningBody({ source, running, labels }) {
      return <Content source={source} running={running} {...(labels === undefined ? {} : { labels })} />;
    },
    {},
  );
}
export default { inject: ['miniSlots', 'locale'], apply: setup };
