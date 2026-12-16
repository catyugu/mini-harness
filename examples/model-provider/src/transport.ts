import type { Context } from '@catyugu/mini-harness/cordis';
import type { ModelCatalogPort } from '@catyugu/mini-harness/llm';
import { accepts } from './echo.ts';

export const inject = ['harnessModels'];

export function apply(ctx: Context) {
  const adapter: Parameters<ModelCatalogPort['registerOverride']>[0] = {
    accepts,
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
  ctx.harnessModels.registerOverride(adapter, 1);
}
