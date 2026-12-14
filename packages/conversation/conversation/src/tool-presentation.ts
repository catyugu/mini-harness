import { contributeFrontend } from '@mini-harness/platform/modules';
import type { Context } from '@mini-harness/cordis';
import { toolRecordId } from './shared/tool-record.ts';
import { projectTool, toolRecord } from './tool-projection.ts';

export default {
  apply(ctx: Context) {
    contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/tool-presentation/frontend/browser');
    ctx.on('runs/tool-activity', function ({ sessionId, runId }, activity, records) {
      if (activity.type === 'output') {
        records.append(toolRecordId(runId, activity.callId), activity.channel, activity.text);
        return;
      }
      const { call, content } = activity;
      const record = toolRecord(runId, call.id, {
        name: call.name,
        arguments: call.arguments,
        state: 'running',
        ...(content ? { content: projectTool(this, { sessionId, tool: call.name, content }) } : {}),
      });
      records.set({ ...record, activity: 'Running ' + record.title + '…' });
    });
  },
};
