import type { Context } from 'mini-harness/cordis';
import type { Sessions } from 'mini-harness/sessions';
import type { RunExecution } from 'mini-harness/conversation-execution/strategy';

export const inject = ['harnessSessions'];
export const provide = ['harnessRunExecution'];

export function apply(ctx: Context) {
  const sessions: Sessions = ctx.harnessSessions;
  ctx.provide('harnessRunExecution', {
    provider: ctx,
    async execute(scope, sessionId, input) {
      const item = await input.deliver();
      if (!item) return;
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
      const answer = 'Scoped echo: ' + item.text;
      input.assistant({
        role: 'assistant',
        provider: undefined,
        model: undefined,
        usage: undefined,
        errorMessage: undefined,
        errorKind: undefined,
        providerData: undefined,
        content: [{ type: 'text', text: answer }],
        stopReason: 'stop',
        timestamp: Date.now(),
      });
    },
  } satisfies RunExecution);
}
