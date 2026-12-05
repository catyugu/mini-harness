import type { Context } from 'mini-harness/cordis';
import type { RunExecution } from 'mini-harness/runs/execution';

export const provide = ['harnessRunExecution'];

export function apply(ctx: Context) {
  ctx.provide('harnessRunExecution', {
    provider: ctx,
    async execute(_scope, _session, input) {
      const item = await input.deliver(['interrupt', 'steer', 'queue']);
      if (!item) return '';
      input.task.signal.throwIfAborted();
      const answer = 'Scoped echo: ' + item.text;
      input.assistant({
        role: 'assistant',
        content: [{ type: 'text', text: answer }],
        stopReason: 'stop',
        timestamp: Date.now(),
      });
      return answer;
    },
  } satisfies RunExecution);
}
