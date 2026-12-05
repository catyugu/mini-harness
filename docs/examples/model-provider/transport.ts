import type { Context } from 'mini-harness/cordis';
import type {} from 'mini-harness/llm';

export const inject = ['harnessModels'];

export function apply(ctx: Context) {
  ctx.effect(() =>
    ctx.harnessModels.registerOverride(
      {
        accepts: ({ provider, id }) => provider === 'example' && id === 'echo',
        async *stream({ signal }) {
          signal.throwIfAborted();
          yield {
            type: 'done',
            message: {
              role: 'assistant',
              content: [{ type: 'text', text: 'Scoped model transport' }],
              stopReason: 'stop',
              timestamp: Date.now(),
            },
          };
        },
      },
      1,
    ),
  );
}
