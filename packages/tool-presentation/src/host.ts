import { contributeFrontend } from '@mini-harness/platform/modules';
import type { Context } from '@mini-harness/cordis';
import { isTextImageContent } from '@mini-harness/llm';
import { entryAddress } from '@mini-harness/scopes';
import type { RecordPublisher, SessionDisplayRecord } from '@mini-harness/sessions/display-record';
import type { ToolPresentationActivity } from '@mini-harness/conversation';
import { toolRecordId, toolRecordOwner, type ToolDisplay, type ToolProjection } from './index.ts';

function projectTool(target: Context, projection: ToolProjection) {
  let { content } = projection;
  for (const { context, callback } of target.events.listeners('tool-presentation/content', target)) {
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

export default {
  apply(ctx: Context) {
    contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/tool-presentation/frontend/browser');
    const instanceId = entryAddress(ctx.fiber).path.join('/');
    const live = new Map<string, Map<string, RecordPublisher>>();
    const record = (runId: string, callId: string, content: ToolDisplay): SessionDisplayRecord => ({
      type: 'record',
      id: toolRecordId(runId, callId),
      plugin: toolRecordOwner,
      instanceId,
      kind: content.name,
      title: content.name,
      content,
    });
    ctx.on('runs/ended', (run) => {
      live.delete(run.id);
    });
    ctx.effect(() => () => {
      for (const calls of live.values()) for (const [id, records] of calls) records.remove(id);
      live.clear();
    });
    ctx.on('conversation/tool-display', function ({ sessionId, runId }, event: ToolPresentationActivity) {
      if (event.type === 'history') {
        const { message, fact } = event;
        const { toolName, toolCallId, state, content } = message;
        const { details, elapsedMs } = fact;
        return record(runId, toolCallId, {
          name: toolName,
          state,
          content: projectTool(this, { sessionId, tool: toolName, content }),
          arguments: event.arguments,
          ...(elapsedMs === undefined ? {} : { elapsedMs }),
          ...(details === undefined ? {} : { details }),
        });
      }
      const { activity, records } = event;
      if (activity.type === 'output') {
        const id = toolRecordId(runId, activity.callId);
        if (live.get(runId)?.has(id)) records.append(id, activity.channel, activity.text);
        return;
      }
      const { call, content } = activity;
      const value = record(runId, call.id, {
        name: call.name,
        arguments: call.arguments,
        state: 'running',
        ...(content ? { content: projectTool(this, { sessionId, tool: call.name, content }) } : {}),
      });
      let calls = live.get(runId);
      if (!calls) live.set(runId, (calls = new Map()));
      calls.set(value.id, records);
      records.set({ ...value, activity: 'Running ' + value.title + '…' });
    });
  },
};
