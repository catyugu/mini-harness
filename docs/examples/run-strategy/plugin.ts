import type { Context } from 'mini-harness/cordis';
import type { SessionLogPort } from 'mini-harness/sessions';
import type { NativeUserMessage, NativeAssistantMessage } from 'mini-harness/llm';
import type { ModelChoice } from 'mini-harness/llm/vocabulary';
import type { ModelPreference } from 'mini-harness/models';
import { displayMessage, type RunExecution, type RunExecutionInput } from 'mini-harness/runs/execution';

export const inject = ['harnessSessions'];
export const provide = ['harnessRunExecution'];

function emitInput(
  { task, emit }: RunExecutionInput,
  log: SessionLogPort,
  message: NativeUserMessage,
  model: ModelChoice,
  inboxId: string,
) {
  const entry = log.append({
    type: 'message',
    message,
    inboxId,
    submissionId: task.id,
    selection: { model },
  });
  return emit({
    type: 'user',
    source: 'user',
    revised: false,
    message: displayMessage(entry, message, task.id),
    model,
  });
}

export function apply(ctx: Context) {
  ctx.provide('harnessRunExecution', {
    execute(scope, session, input) {
      if (input.revision) throw new Error('The example strategy accepts fresh input only.');
      return ctx.fiber.run(async (signal) => {
        const log = ctx.harnessSessions.log(session.id);
        const preference: ModelPreference | undefined = scope.get('harnessModelPreference');
        const model = preference?.recent() ?? { provider: 'example', id: 'echo' };
        let answer = '';
        await input.inbox.deliver(
          ['interrupt', 'steer', 'queue'],
          signal,
          async (item) => item,
          async (item) => {
            const message: NativeUserMessage = {
              role: 'user',
              content: [{ type: 'text', text: item.text }, ...item.images],
              timestamp: Date.now(),
            };
            await emitInput(input, log, message, model, item.id);
            signal.throwIfAborted();
            answer = 'Scoped echo: ' + item.text;
            const reply: NativeAssistantMessage = {
              role: 'assistant',
              content: [{ type: 'text', text: answer }],
              stopReason: 'stop',
              timestamp: Date.now(),
            };
            const entry = log.append({ type: 'message', message: reply });
            await input.emit({ type: 'assistant-end', message: displayMessage(entry, reply, input.task.id) });
            await input.emit({ type: 'complete', text: answer });
          },
          true,
        );
        return answer;
      }, input.signal);
    },
  } satisfies RunExecution);
}
