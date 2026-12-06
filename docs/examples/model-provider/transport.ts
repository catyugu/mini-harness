import type { Context } from 'mini-harness/cordis';
import type { ModelCatalogPort } from 'mini-harness/models';

export const inject = ['harnessModels'];

export function apply(ctx: Context) {
  const adapter: Parameters<ModelCatalogPort['registerOverride']>[0] = {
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
  };
  ctx.effect(() => ctx.harnessModels.registerOverride(adapter, 1));
}
