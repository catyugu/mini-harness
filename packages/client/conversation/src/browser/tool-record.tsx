import { Service, type Context } from 'mini-harness/cordis';
import type { ComponentType, ReactNode } from 'react';
import type { ToolLabel, ToolPartProps, ToolView } from './tool-api.ts';
import type { FactoryComponentPropsOf, PropsLocale, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { toolRecordOwner, type ToolDisplay } from '@mini-harness/conversation/tool-record';
import { DisclosureRow } from '@mini-harness/ui-components';
import { ViewBoundary } from '@mini-harness/ui-renderer/browser/slot';
import { imageMimeType } from '@mini-harness/input/attachment';
import type { RecordViewProps } from './history-api.tsx';
import { textOf } from './conversation/timeline.ts';
import { createNotifier } from '@mini-harness/ui-runtime/observable';

const en = {
  output: 'Tool output',
  finished: 'Done',
  running: 'Running',
  denied: 'Denied',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
  error: 'Failed',
};

function DefaultOutput({ tool, t }: { tool: ToolView; t: TranslateNS<'tools'> }) {
  const text = textOf(tool.content) || Object.values(tool.streams ?? {}).join('');
  return (
    <>
      {text && <pre className="code-block">{text}</pre>}
      {tool.content?.map(
        (block, index) =>
          block.type === 'image' &&
          imageMimeType.test(block.mimeType) &&
          block.data && (
            <img
              key={index}
              alt={t('output')}
              loading="lazy"
              src={'data:' + block.mimeType + ';base64,' + block.data}
            />
          ),
      )}
    </>
  );
}

function DefaultPart({ children }: ToolPartProps) {
  return children;
}

function ToolCard({
  record,
  sessionId,
  signal,
  useFactorySlot,
  t,
}: FactoryComponentPropsOf<'conversation.tool-card'> & PropsLocale<'tools'>) {
  const { content, streams } = record;
  const tool: ToolView = { ...(content as ToolDisplay), ...(streams === undefined ? {} : { streams }) };
  const elapsed = tool.elapsedMs;
  const Summary = useFactorySlot('summary', DefaultPart);
  const Status = useFactorySlot('status', DefaultPart);
  const Input = useFactorySlot('input', DefaultPart);
  const Output = useFactorySlot('output', DefaultPart);
  const args = tool.arguments !== undefined && (
    <pre className="tool-arguments code-block">{JSON.stringify(tool.arguments, null, 2)}</pre>
  );
  function part(View: ComponentType<ToolPartProps>, children?: ReactNode) {
    return (
      <ViewBoundary fallback={children}>
        <View record={record} sessionId={sessionId} signal={signal} tool={tool}>
          {children}
        </View>
      </ViewBoundary>
    );
  }
  return (
    <DisclosureRow
      className="tool-card ui-record"
      data-state={tool.state}
      title={tool.name.replaceAll('_', ' ')}
      summaryContent={
        <>
          {part(Summary)}
          {elapsed !== undefined && Number.isFinite(elapsed) && (
            <span className="tool-duration">
              {elapsed < 1000 ? Math.round(elapsed) + ' ms' : (elapsed / 1000).toFixed(1) + ' s'}
            </span>
          )}
          <span className="tool-state">{part(Status, t(tool.state))}</span>
        </>
      }
    >
      <div className="tool-content">
        {part(Input, args)}
        {part(Output, <DefaultOutput tool={tool} t={t} />)}
      </div>
    </DisclosureRow>
  );
}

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

class ToolLabels {
  private labels: ReadonlyMap<string, ToolLabel> = new Map();
  private readonly changes: ReturnType<typeof createNotifier>;
  readonly subscribe: ReturnType<typeof createNotifier>['subscribe'];
  getSnapshot = () => this.labels;
  constructor(ctx: Context) {
    this.changes = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
    this.subscribe = this.changes.subscribe;
  }
  register(kind: string, label: ToolLabel) {
    return Service.caller(this).effect(() => {
      if (this.labels.has(kind)) throw new Error('Duplicate tool label: ' + kind);
      this.labels = new Map(this.labels).set(kind, label);
      this.changes.notify();
      return () => {
        const next = new Map(this.labels);
        next.delete(kind);
        this.labels = next;
        this.changes.notify();
      };
    });
  }
}

export default {
  inject: ['miniSlots', 'locale'],
  provide: ['miniToolLabels'],
  apply(ctx: Context) {
    ctx.locale.register('tools', { en, zh });
    ctx.provide('miniToolLabels', Service.track(new ToolLabels(ctx)));
    const slots = ctx.miniSlots;
    slots.declare('conversation.tool-view', 'keyed');
    slots.registerFactory(
      'conversation.tool-card',
      slots.bind((_owner: FactoryComponentPropsOf<'conversation.tool-card'>) => ({}), ToolCard, 'tools'),
    );
    slots.register(
      'conversation.record',
      slots.bind(
        (_owner: RecordViewProps) => ({}),
        function ToolRecord({ record, sessionId, renderSlot, renderFactorySlot }) {
          const owner = { record, sessionId };
          return renderSlot('conversation.tool-view', owner, {
            entryKey: record.kind,
            fallback: renderFactorySlot('conversation.tool-card', owner),
          });
        },
        'tools',
      ),
      { key: toolRecordOwner + ':*', children: ['conversation.tool-view'] },
    );
  },
};
