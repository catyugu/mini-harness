import { Context } from '@catyugu/mini-harness/cordis';
import type { Sessions } from '@catyugu/mini-harness/sessions';
import type { RunExecution } from '@catyugu/mini-harness/conversation';

export const inject = ['harnessSessions'];
export const provide = ['harnessRunExecution'];

export function apply(ctx: Context) {
  const sessions: Sessions = ctx.harnessSessions;
  ctx.provide('harnessRunExecution', {
    async execute(scope, sessionId, input) {
      let text = '';
      const received = await input.advance({
        prepare: async (item) => {
          text = item.text;
          return { content: [{ type: 'text', text }, ...item.images] };
        },
      });
      if (!received) return;
      input.task.signal.throwIfAborted();
      const records = ctx
        .isolate('harnessTaskRecords', scope[Context.isolate].harnessTaskRecords)
        .get('harnessTaskRecords')!
        .publisher();
      const id = input.task.id + ':echo';
      records.set({
        id,
        kind: 'status',
        title: 'Echo',
      });
      records.append(id, 'text', 'Preparing echo');
      sessions.records(sessionId, records.owner).append({}, { id, kind: 'status', title: 'Echo complete' });
      const answer = 'Scoped echo: ' + text;
      input.assistant({
        role: 'assistant',
        content: [{ type: 'text', text: answer }],
        stopReason: 'stop',
        timestamp: Date.now(),
      });
    },
  } satisfies RunExecution);
}
