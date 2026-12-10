import { Service, type Context } from 'mini-harness/cordis';
import type { ReactNode } from 'react';
import type { ToolLabel, ToolParts, ToolView } from './tool-api.ts';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { toolRecordOwner, type ToolDisplay } from '@mini-harness/conversation-execution/tool-record';
import { Icon } from '@mini-harness/ui-components';
import { ViewBoundary } from '@mini-harness/ui-slots/browser/slot';
import { imageMimeType } from '@mini-harness/input/attachment';
import type { RecordViewProps } from './history-api.tsx';
import { textOf } from './conversation/timeline.ts';

type Renderer = (tool: ToolView, context: RecordViewProps) => ReactNode;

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

function Part({
  render,
  tool,
  context,
  fallback,
}: {
  render: Renderer;
  tool: ToolView;
  context: RecordViewProps;
  fallback?: ReactNode;
}) {
  const content = render(tool, context);
  return content === undefined ? fallback : content;
}

function ToolCard(context: RecordViewProps & { parts: ToolParts; t: TranslateNS<'tools'> }) {
  const { parts, t } = context;
  const { content, streams } = context.record;
  const tool: ToolView = { ...(content as ToolDisplay), ...(streams === undefined ? {} : { streams }) };
  const elapsed = tool.elapsedMs;
  const args = tool.arguments !== undefined && (
    <pre className="tool-arguments code-block">{JSON.stringify(tool.arguments, null, 2)}</pre>
  );
  function part(render: Renderer | undefined, fallback?: ReactNode) {
    return render ? (
      <ViewBoundary fallback={fallback}>
        <Part render={render} tool={tool} context={context} fallback={fallback} />
      </ViewBoundary>
    ) : (
      fallback
    );
  }
  return (
    <details className="tool-card ui-record ui-disclosure" data-state={tool.state}>
      <summary>
        <Icon name="chevron" />
        <strong className="ui-record-label" title={tool.name}>
          {tool.name.replaceAll('_', ' ')}
        </strong>
        {part(parts.summary)}
        {elapsed !== undefined && Number.isFinite(elapsed) && (
          <span className="tool-duration">
            {elapsed < 1000 ? Math.round(elapsed) + ' ms' : (elapsed / 1000).toFixed(1) + ' s'}
          </span>
        )}
        <span className="tool-state">{part(parts.status, t(tool.state))}</span>
      </summary>
      <div className="tool-content">
        {part(parts.input, args)}
        {part(parts.output, <DefaultOutput tool={tool} t={t} />)}
        {part(parts.action)}
      </div>
    </details>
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

class ToolPresentation {
  private labels: ReadonlyMap<string, ToolLabel> = new Map();
  private readonly listeners = new Set<() => void>();
  getSnapshot = () => this.labels;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private changed() {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        this.ctx.logger.error(error);
      }
    }
  }
  constructor(private readonly ctx: Context) {}
  renderer(parts: ToolParts = {}) {
    return this.ctx.miniSlots.bind((_owner: RecordViewProps) => ({ parts }), ToolCard, 'tools');
  }
  registerLabel(kind: string, label: ToolLabel) {
    return Service.caller(this).effect(() => {
      if (this.labels.has(kind)) throw new Error('Duplicate tool label: ' + kind);
      this.labels = new Map(this.labels).set(kind, label);
      this.changed();
      return () => {
        const next = new Map(this.labels);
        next.delete(kind);
        this.labels = next;
        this.changed();
      };
    });
  }
}

export default {
  inject: ['miniSlots', 'locale'],
  provide: ['miniToolPresentation'],
  apply(ctx: Context) {
    ctx.locale.register('tools', { en, zh });
    const presentation = Service.track(new ToolPresentation(ctx));
    ctx.provide('miniToolPresentation', presentation);
    ctx.miniSlots.register('conversation.record', presentation.renderer(), { key: toolRecordOwner + ':*' });
  },
};
