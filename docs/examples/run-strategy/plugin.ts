import type { Context } from 'mini-harness/cordis';
import type { ModelPreference } from 'mini-harness/models';
import type { InboxItem, PreparedRunInput, RunExecution } from 'mini-harness/runs/execution';

export const provide = ['harnessRunExecution'];

export function apply(ctx: Context) {
  ctx.provide('harnessRunExecution', {
    execute(scope, _session, input) {
      return ctx.fiber.run(async (signal) => {
        const preference: ModelPreference | undefined = scope.get('harnessModelPreference');
        const model = preference?.recent() ?? { provider: 'example', id: 'echo' };
        async function prepare(
          item: Pick<InboxItem, 'text' | 'images' | 'input'>,
        ): Promise<PreparedRunInput> {
          return {
            content: [{ type: 'text', text: item.text }, ...item.images],
            presentation: item.input ?? { userText: item.text, attachments: [] },
            selection: { model },
          };
        }
        const { revision, inbox } = input;
        const item =
          revision ?? (await inbox.deliver(['interrupt', 'steer', 'queue'], signal, prepare, true));
        if (!item) return '';
        if (revision) revision.commit(await prepare(revision));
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
