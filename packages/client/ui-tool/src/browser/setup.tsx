import type { Context } from '@catyugu/mini-harness/cordis';
import { ToolCard } from './tool-view.tsx';
import type { SlotComponentPropsOf, PropsLocale } from '@mini-harness/ui-slots/browser/api';
import { toolRecordOwner } from '@mini-harness/conversation/tool-record';

export default {
  inject: ['miniSlots', 'locale'],
  apply(ctx: Context) {
    ctx.miniSlots.inject('conversation.record', () =>
      ctx.miniSlots.register(
        {
          name: 'conversation.record',
          key: toolRecordOwner + ':*',
          locale: 'common',
          children: { 'conversation.tool-view': { kind: 'keyed', scope: 'session' } },
        },
        function ToolRecord(
          props: SlotComponentPropsOf<'conversation.record', unknown, 'conversation.tool-view'> &
            PropsLocale<'common'>,
        ) {
          const { record, renderSlot } = props;
          return renderSlot(
            'conversation.tool-view',
            { record },
            {
              entryKey: record.kind,
              fallback: <ToolCard {...props} />,
            },
          );
        },
      ),
    );
  },
};
