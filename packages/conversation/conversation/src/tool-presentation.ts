import type { Context } from '@catyugu/mini-harness/cordis';
import { toolRecordId } from './shared/tool-record.ts';
import { projectTool, toolRecord } from './tool-projection.ts';

export default {
  apply(ctx: Context) {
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

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-server/manifest',
    entry: '@catyugu/mini-harness/plugins/tool-presentation/client',
  },
};
