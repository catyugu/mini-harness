import type { Context } from '@catyugu/mini-harness/cordis';
import type { Sessions } from '@catyugu/mini-harness/sessions';
import type { RunExecution } from '@catyugu/mini-harness/conversation/strategy';

export const inject = ['harnessSessions'];
export const provide = ['harnessRunExecution'];

export function apply(ctx: Context) {
  const sessions: Sessions = ctx.harnessSessions;
  ctx.provide('harnessRunExecution', {
    provider: ctx,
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
      const owner = { pluginId: 'run-strategy', instanceId: 'run-strategy' };
      const records = scope.get('harnessRunRecords');
      if (!records) throw new Error('A live Run record publisher is required');
      const id = input.task.id + ':echo';
      records.set({
        type: 'record',
        id,
        plugin: owner.pluginId,
        instanceId: owner.instanceId,
        kind: 'status',
        title: 'Echo',
      });
      records.append(id, 'text', 'Preparing echo');
      sessions.records(sessionId, owner).append({}, { id, kind: 'status', title: 'Echo complete' });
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
