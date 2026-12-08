import type { Context } from 'mini-harness/cordis';
import type { ReactNode } from 'react';
import { toolRecordOwner, type ToolDisplay } from '@mini-harness/conversation-execution/tool-record';
import { Icon } from '@mini-harness/ui-components';
import { ViewBoundary } from '@mini-harness/ui-slots/browser/slot';
import { imageMimeType } from '@mini-harness/input/attachment';
import type { RecordViewProps } from './history-api.tsx';
import { textOf } from './conversation/timeline.ts';

export type ToolView = ToolDisplay & { streams?: Readonly<Record<string, string>> };
type Renderer = (tool: ToolView, context: RecordViewProps) => ReactNode;

export { toolRecordOwner };

const labels = {
  finished: 'Done',
  running: 'Running',
  denied: 'Denied',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
  error: 'Failed',
};

function DefaultOutput({ tool }: { tool: ToolView }) {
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
              alt="Tool output"
              loading="lazy"
              src={'data:' + block.mimeType + ';base64,' + block.data}
            />
          ),
      )}
    </>
  );
}

export function toolCard(
  parts: Partial<Record<'status' | 'summary' | 'input' | 'output' | 'action', Renderer>> = {},
) {
  function Part({
    render,
    tool,
    context,
    fallback,
  }: {
    render?: Renderer;
    tool: ToolView;
    context: RecordViewProps;
    fallback?: ReactNode;
  }) {
    const content = render?.(tool, context);
    return content === undefined ? fallback : content;
  }

  return function ToolCard(context: RecordViewProps) {
    const { content, streams } = context.record;
    const tool: ToolView = { ...(content as ToolDisplay), streams };
    const elapsed = tool.elapsedMs;
    const args = tool.arguments !== undefined && (
      <pre className="tool-arguments code-block">{JSON.stringify(tool.arguments, null, 2)}</pre>
    );
    const output = <DefaultOutput tool={tool} />;
    return (
      <details className="tool-card ui-record ui-disclosure" data-state={tool.state}>
        <summary>
          <Icon name="chevron" />
          <strong className="ui-record-label" title={tool.name}>
            {tool.name.replaceAll('_', ' ')}
          </strong>
          <ViewBoundary>
            <Part render={parts.summary} tool={tool} context={context} />
          </ViewBoundary>
          {elapsed !== undefined && Number.isFinite(elapsed) && (
            <span className="tool-duration">
              {elapsed < 1000 ? Math.round(elapsed) + ' ms' : (elapsed / 1000).toFixed(1) + ' s'}
            </span>
          )}
          <span className="tool-state">
            <ViewBoundary fallback={labels[tool.state]}>
              <Part render={parts.status} tool={tool} context={context} fallback={labels[tool.state]} />
            </ViewBoundary>
          </span>
        </summary>
        <div className="tool-content">
          <ViewBoundary fallback={args}>
            <Part render={parts.input} tool={tool} context={context} fallback={args} />
          </ViewBoundary>
          <ViewBoundary fallback={output}>
            <Part render={parts.output} tool={tool} context={context} fallback={output} />
          </ViewBoundary>
          <ViewBoundary>
            <Part render={parts.action} tool={tool} context={context} />
          </ViewBoundary>
        </div>
      </details>
    );
  };
}

export default {
  inject: ['miniMessages'],
  apply(ctx: Context) {
    ctx.miniMessages.registerRecord(toolRecordOwner, '*', toolCard());
  },
};
