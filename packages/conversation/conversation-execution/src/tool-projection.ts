import type { Context } from 'mini-harness/cordis';
import { isTextImageContent, type NativeToolMessage } from '@mini-harness/llm/api';
import type { SessionDisplayRecord } from '@mini-harness/sessions/display-record';
import type { ToolProjection } from './execution-events.ts';
import { toolRecordOwner, type ToolDisplay } from './shared/tool-record.ts';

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

export function toolRecordId(runId: string, callId: string) {
  return toolRecordOwner + ':' + JSON.stringify([runId, callId]);
}

export function toolRecord(runId: string, callId: string, content: ToolDisplay): SessionDisplayRecord {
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
