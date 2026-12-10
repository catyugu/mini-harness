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

export function toolCard(
  parts: Partial<Record<'status' | 'summary' | 'input' | 'output' | 'action', Renderer>> = {},
) {
  return function ToolCard(context: RecordViewProps) {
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
          <span className="tool-state">{part(parts.status, labels[tool.state])}</span>
        </summary>
        <div className="tool-content">
          {part(parts.input, args)}
          {part(parts.output, <DefaultOutput tool={tool} />)}
          {part(parts.action)}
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
