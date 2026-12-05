import type { Context } from 'mini-harness/cordis';
import { toolRecord, toolRecordId } from './shared/stream.ts';
import type {} from './execution-events.ts';

export const metadata = {
  title: 'Tool presentation',
  description: 'Publish foreground tool results and output as conversation records.',
  browser: 'packages/conversation/src/browser/tool-record.js',
};

export default {
  apply(ctx: Context) {
    ctx.on('runs/tool-presentation', (records, runId) => {
      return {
        start(call) {
          const record = toolRecord(runId, call.id, {
            name: call.name,
            arguments: call.arguments,
            state: 'running',
          });
          records.set(record);
        },
        update(call, { content, details }) {
          records.set(
            toolRecord(runId, call.id, {
              name: call.name,
              arguments: call.arguments,
              state: 'running',
              content,
              details,
            }),
          );
        },
        write(call, text, channel) {
          records.append(toolRecordId(runId, call.id), channel, text);
        },
      };
    });
  },
};
