import type { Context } from 'mini-harness/cordis';
import { projectTool, toolRecord } from './tool-projection.ts';
import { toolRecordId } from './shared/tool-record.ts';

export const metadata = {
  title: 'Tool presentation',
  description: 'Show live foreground tool progress and render tool records.',
  browser: 'packages/conversation/conversation/src/browser/tool-record.js',
};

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
        content: content && projectTool(this, { sessionId, tool: call.name, content }),
      });
      records.set({ ...record, activity: 'Running ' + record.title + '…' });
    });
  },
};
