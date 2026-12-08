import type { Plugin } from 'mini-harness/cordis';
import type { PluginData } from '@mini-harness/plugin-api/services';
import type { AcceptedInput } from '@mini-harness/input/message';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';

export default {
  inject: ['harnessModels', 'harnessPluginData'],
  provide: ['harnessModelPreference'],
  apply(ctx) {
    const data: PluginData = ctx.harnessPluginData;
    let current = data.read<ModelChoice | null>('recent-model', null);
    ctx.on('runs/input-accepted', ({ source, requestedModel, model }: AcceptedInput) => {
      if (source !== 'user' || !requestedModel || !model || !ctx.harnessModels.resolve(model)) return;
      const changed = current?.provider !== model.provider || current.id !== model.id;
      current = { ...model };
      try {
        data.write('recent-model', model);
      } catch (error) {
        ctx.logger.warn('Could not save recent model: %s', String(error));
      }
      if (changed)
        void ctx.parallel('models/recent-changed').catch((error) => ctx.logger.warn(String(error)));
    });
    ctx.provide('harnessModelPreference', {
      recent: () => (current && ctx.harnessModels.resolve(current) ? { ...current } : null),
    });
  },
} satisfies Plugin.Object;
