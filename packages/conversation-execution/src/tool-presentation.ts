import type { Context } from 'mini-harness/cordis';
import { isTextImageContent, type NativeToolMessage, type ToolCallPart } from '@mini-harness/llm/api';
import type { RecordPublisher, SessionDisplayRecord } from '@mini-harness/sessions/display-record';
import { toolRecordOwner, type ToolDisplay } from './shared/tool-record.ts';

export interface ToolProjection {
  sessionId: string;
  tool: string;
  content: NativeToolMessage['content'];
}

export type ToolActivity =
  | { type: 'progress'; content?: NativeToolMessage['content'] }
  | { type: 'output'; text: string; channel: string };

type ToolProjectionHandler = (projection: ToolProjection) => NativeToolMessage['content'] | undefined;

declare module 'mini-harness/cordis' {
  interface Events {
    'conversation/tool-projection': ToolProjectionHandler;
    'runs/tool-activity'(
      this: Context,
      source: Readonly<{ sessionId: string; runId: string }>,
      call: ToolCallPart,
      activity: ToolActivity,
      records: RecordPublisher,
    ): void;
  }
}

export function projectTool(target: Context, projection: ToolProjection) {
  let { content } = projection;
  for (const { context, callback } of target.events.listeners('conversation/tool-projection', target)) {
    try {
      const result = callback(structuredClone({ ...projection, content }));
      if (result === undefined) continue;
      if (!isTextImageContent(result)) throw new Error('Invalid tool projection');
      content = structuredClone(result);
    } catch (error) {
      context.logger.warn('Tool projection failed: %s', String(error));
    }
  }
  return content;
}

function toolRecordId(runId: string, callId: string) {
  return toolRecordOwner + ':' + JSON.stringify([runId, callId]);
}

function toolRecord(runId: string, callId: string, content: ToolDisplay): SessionDisplayRecord {
  return {
    type: 'record',
    id: toolRecordId(runId, callId),
    plugin: toolRecordOwner,
    instanceId: toolRecordOwner,
    kind: content.name,
    title: content.name,
    content,
  };
}

export type ToolContentProjection = (
  tool: string,
  content: NativeToolMessage['content'],
) => NativeToolMessage['content'];

export function projectToolResult(
  runId: string,
  message: NativeToolMessage,
  args: unknown,
  projectContent?: ToolContentProjection,
) {
  const { details, detailKeys, toolName, toolCallId, state, content, elapsedMs } = message;
  return toolRecord(runId, toolCallId, {
    name: toolName,
    state,
    content: projectContent ? projectContent(toolName, content) : content,
    arguments: args,
    elapsedMs,
    details:
      details && detailKeys
        ? Object.fromEntries(
            detailKeys.filter((key) => Object.hasOwn(details, key)).map((key) => [key, details[key]]),
          )
        : undefined,
  });
}

export const metadata = {
  title: 'Tool presentation',
  description: 'Show live foreground tool progress and render tool records.',
  browser: 'packages/conversation/src/browser/tool-record.js',
};

export default {
  apply(ctx: Context) {
    ctx.on('runs/tool-activity', function ({ sessionId, runId }, call, activity, records) {
      if (activity.type === 'output') {
        records.append(toolRecordId(runId, call.id), activity.channel, activity.text);
        return;
      }
      const { content } = activity;
      const record = toolRecord(runId, call.id, {
        name: call.name,
        arguments: call.arguments,
        state: 'running',
        content: content && projectTool(this, { sessionId, tool: call.name, content }),
      });
      records.set({ ...record, activity: 'Running ' + record.title + '…' });
    });
  },
};
