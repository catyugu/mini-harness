import {
  toolRecordOwner,
  type LiveRecord,
  type RunHistoryEntry,
  type ToolDisplay,
} from '@mini-harness/conversation-execution/stream';
import { scopeTarget } from '@mini-harness/plugin-api/scopes';
import { isTextImageContent, type NativeToolMessage } from '@mini-harness/llm/api';
import type { Context } from 'mini-harness/cordis';

export interface ToolProjection {
  sessionId: string;
  tool: string;
  content: NativeToolMessage['content'];
}

type ToolProjectionHandler = (projection: ToolProjection) => NativeToolMessage['content'] | undefined;

declare module 'mini-harness/cordis' {
  interface Events {
    'conversation/tool-projection': ToolProjectionHandler;
    'conversation/waiting-for-user'(sessionId: string): true | void;
  }
}

function projectTool(ctx: Context, projection: ToolProjection) {
  let { content } = projection;
  for (const { context, callback } of ctx.events.listeners(
    'conversation/tool-projection',
    scopeTarget(ctx, ctx.harnessSessions.runScope(projection.sessionId)),
  )) {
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

export function projectHistory(
  ctx: Context,
  sessionId: string,
  timeline: RunHistoryEntry[],
): RunHistoryEntry[] {
  return timeline.map((entry) =>
    entry.type === 'message' && entry.role === 'toolResult'
      ? { ...entry, content: projectTool(ctx, { sessionId, tool: entry.toolName, content: entry.content }) }
      : entry,
  );
}

export function projectRecord(ctx: Context, sessionId: string, record: LiveRecord): LiveRecord {
  if (record.plugin !== toolRecordOwner) return record;
  const data = record.content as ToolDisplay;
  if (!data.content) return record;
  return {
    ...record,
    content: {
      ...data,
      content: projectTool(ctx, {
        sessionId,
        tool: data.name,
        content: data.content,
      }),
    },
  };
}
