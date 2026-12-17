import { contributeFrontend } from '@mini-harness/frontend-contribution';
import type { Context } from '@mini-harness/cordis';
import { isTextImageContent } from '@mini-harness/llm';
import type { SessionDisplayRecord } from '@mini-harness/sessions/display-record';
import type { ToolPresentationActivity } from '@mini-harness/conversation';
import { toolRecordId, type ToolDisplay, type ToolProjection } from './index.ts';

function projectTool(target: Context, projection: ToolProjection) {
  let { content } = projection;
  for (const { context, callback } of target.events.listeners('tool-presentation/content', target)) {
    try {
      const draft = callback(structuredClone({ ...projection, content }));
      if (draft === undefined) continue;
      const result: unknown = JSON.parse(JSON.stringify(draft));
      if (!isTextImageContent(result)) throw new Error('Invalid tool projection');
      content = result;
    } catch (error) {
      context.logger.warn('Tool projection failed: %s', String(error));
    }
  }
  return content;
}

export default {
  inject: ['harnessConversation'],
  apply(ctx: Context) {
    contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/tool-presentation/frontend/browser');
    const record = (
      runId: string,
      callId: string,
      content: ToolDisplay,
    ): Omit<SessionDisplayRecord, 'type' | 'plugin' | 'instanceId'> => ({
      id: toolRecordId(runId, callId),
      kind: content.name,
      title: content.name,
      content,
    });
    ctx.on('conversation/tool-display', function ({ sessionId, runId }, event: ToolPresentationActivity) {
      if (event.type === 'history') {
        const { toolName, toolCallId, details, elapsedMs } = event.fact;
        const message = event.message;
        return record(runId, toolCallId, {
          name: toolName,
          state:
            event.fact.state === 'finished' && message?.state !== 'finished' ? 'pending' : event.fact.state,
          ...(message
            ? { content: projectTool(this, { sessionId, tool: toolName, content: message.content }) }
            : {}),
          arguments: event.arguments,
          ...(elapsedMs === undefined ? {} : { elapsedMs }),
          ...(message?.state === event.fact.state && details !== undefined ? { details } : {}),
        });
      }
      const records = ctx.harnessConversation.records(sessionId);
      if (event.type === 'output') {
        const id = toolRecordId(runId, event.callId);
        records.append(id, event.channel, event.text);
        return;
      }
      const { call, content } = event;
      const value = record(runId, call.id, {
        name: call.name,
        arguments: call.arguments,
        state: 'running',
        ...(content ? { content: projectTool(this, { sessionId, tool: call.name, content }) } : {}),
      });
      records.set({ ...value, activity: 'Running ' + value.title + '…' });
    });
  },
};
