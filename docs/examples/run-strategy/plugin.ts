import type { Context } from 'mini-harness/cordis';
import type { RunExecution } from 'mini-harness/runs/execution';

export const provide = ['harnessRunExecution'];

export function apply(ctx: Context) {
  ctx.provide('harnessRunExecution', {
    execute(_scope, _session, input) {
      return ctx.fiber.run(async (signal) => {
        const { revision, inbox } = input;
        const item = revision?.input ?? (await inbox.deliver(['interrupt', 'steer', 'queue'], signal));
        if (!item) return '';
        revision?.commit();
        signal.throwIfAborted();
        const answer = 'Scoped echo: ' + item.text;
        input.assistant({
          role: 'assistant',
          content: [{ type: 'text', text: answer }],
          stopReason: 'stop',
          timestamp: Date.now(),
        });
        return answer;
      }, input.signal);
    },
  } satisfies RunExecution);
}
