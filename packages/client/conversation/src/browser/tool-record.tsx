import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { FactoryViewProps, SlotProps } from '@mini-harness/ui-slots/browser/api';
import { toolRecordOwner, type ToolDisplay } from '@mini-harness/conversation/tool-record';
import { DisclosureRow } from '@mini-harness/ui-components';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { RecordViewProps } from './history-api.tsx';
import type { ToolView, ToolViewProps } from './tool-api.ts';
import { textOf } from './conversation/timeline.ts';
import { imageMimeType } from '@mini-harness/input/attachment';

const en = {
  output: 'Tool output',
  finished: 'Done',
  running: 'Running',
  denied: 'Denied',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
  error: 'Failed',
};
const zh: Record<keyof typeof en, string> = {
  output: '工具输出',
  finished: '完成',
  running: '运行中',
  denied: '已拒绝',
  skipped: '已跳过',
  cancelled: '已取消',
  error: '失败',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    tools: keyof typeof en;
  }
}

export default {
  inject: ['miniSlots', 'locale'],
  apply(ctx: Context) {
    ctx.locale.register('tools', { en, zh });
    const slots = ctx.miniSlots;
    const Title = slots.bind(
      (_owner: Observable<ToolViewProps>) => ({ hooks: { views: slots.outlet('tool.call.toolview') } }),
      'tools',
    )(({ tool, useViews, text }) => {
      const label = useViews((views) => views.find((view) => view.key === tool.name)?.metadata?.title);
      return <>{label ? text(label) : tool.name.replaceAll('_', ' ')}</>;
    });
    const Status = slots.bind(
      (_owner: Observable<ToolViewProps>) => ({}),
      'tools',
    )(({ tool, t }) => <>{t(tool.state)}</>);
    const Output = ({ tool }: ToolViewProps) => {
      const text = textOf(tool.content) || Object.values(tool.streams ?? {}).join('');
      return (
        <>
          {text && <pre className="code-block">{text}</pre>}
          <Slot name="tool.call.images" owner={{ tool }} />
        </>
      );
    };
    slots.registerFactory(
      'tool.call.card',
      function ToolCard({ record, sessionId, components }: FactoryViewProps<'tool.call.card'>) {
        const tool: ToolView = {
          ...(record.content as ToolDisplay),
          ...(record.streams === undefined ? {} : { streams: record.streams }),
        };
        const props = { tool, record, sessionId };
        const elapsed = tool.elapsedMs;
        return (
          <DisclosureRow
            className="tool-card ui-record"
            data-state={tool.state}
            title={
              <>
                <span className="ui-record-label" title={tool.name}>
                  <components.title {...props} />
                </span>
                <components.summary {...props} />
                {elapsed !== undefined && Number.isFinite(elapsed) && (
                  <span className="tool-duration">
                    {elapsed < 1000 ? Math.round(elapsed) + ' ms' : (elapsed / 1000).toFixed(1) + ' s'}
                  </span>
                )}
                <span className="tool-state">
                  <components.status {...props} />
                </span>
              </>
            }
          >
            <div className="tool-content">
              <components.input {...props} />
              <components.output {...props} />
              <components.action {...props} />
            </div>
          </DisclosureRow>
        );
      },
      {
        scope: 'session',
        children: { 'tool.call.images': { kind: 'single', scope: 'session' } },
        slots: {
          title: { scope: 'session', component: Title },
          status: { scope: 'session', component: Status },
          summary: { scope: 'session', component: () => null },
          action: { scope: 'session', component: () => null },
          input: {
            scope: 'session',
            component: ({ tool }) =>
              tool.arguments === undefined ? null : (
                <pre className="tool-arguments code-block">{JSON.stringify(tool.arguments, null, 2)}</pre>
              ),
          },
          output: { scope: 'session', component: Output },
        },
      },
    );
    const Images = slots.factory('conversation.images.content');
    slots.register(
      'tool.call.images',
      slots.bind(
        (_owner: Observable<SlotProps<'tool.call.images'>>) => ({ Images }),
        'tools',
      )(function ToolImages({ tool, Images }) {
        const images = (tool.content ?? []).flatMap((block) =>
          block.type === 'image' && imageMimeType.test(block.mimeType) && block.data
            ? [{ preview: { url: 'data:' + block.mimeType + ';base64,' + block.data } }]
            : [],
        );
        return <Images images={images} align="start" />;
      }),
      {},
    );
    const Default = slots.factory('tool.call.card');
    slots.register(
      'conversation.record',
      slots.bind(
        (_owner: Observable<RecordViewProps>) => ({ Default }),
        'tools',
      )(({ record, sessionId, Default }) => (
        <Slot
          name="tool.call.toolview"
          entryKey={(record.content as ToolDisplay).name}
          owner={{ record, sessionId }}
          fallback={<Default record={record} sessionId={sessionId} />}
        />
      )),
      {
        key: toolRecordOwner + ':*',
        metadata: { placement: 'turn' },
        children: { 'tool.call.toolview': { kind: 'keyed', scope: 'session' } },
      },
    );
  },
};
