import type { Plugin } from '@mini-harness/cordis';
import { Type, type Static } from 'typebox';
import { defineConfig } from '@mini-harness/platform/config';
import { entryAddress } from '@mini-harness/scopes';
import type { DeliveredInput } from '@mini-harness/input';
import { ModelChoiceSchema } from '@mini-harness/llm';
import type { ModelPreference } from '@mini-harness/model-selection';

const schema = Type.Object({ model: Type.Union([ModelChoiceSchema, Type.Null()], { default: null }) });
type Config = Static<typeof schema>;
const Config = defineConfig(schema, ({ model }) =>
  model && (!model.provider || !model.id) ? 'Invalid default model selection' : undefined,
);

export default {
  Config,
  inject: ['harnessModels', 'harnessProfile'],
  provide: ['harnessModelPreference'],
  apply(ctx) {
    const { path } = entryAddress(ctx.fiber);
    const current = () => (ctx.fiber.effectiveConfig as Config).model;
    ctx.on('internal/update', () => {});
    let published = current();
    ctx.on('profile/committed', () => {
      const model = current();
      if (published?.provider === model?.provider && published?.id === model?.id) return;
      published = model;
      return ctx.parallel('models/recent-changed').catch((error) => ctx.logger.warn(String(error)));
    });
    ctx.on('conversation/input-delivered', ({ source, requestedModel, model }: DeliveredInput) => {
      if (source !== 'user' || !requestedModel || !model || !ctx.harnessModels.resolve(model)) return;
      return ctx.harnessProfile
        .editConfig(path.at(-1)!, (raw) => ({ ...raw, model }))
        .catch((error) => ctx.logger.warn('Could not save recent model: %s', String(error)));
    });
    ctx.provide('harnessModelPreference', {
      recent: () => {
        const model = current();
        return model ? { ...model } : null;
      },
    } satisfies ModelPreference);
  },
} satisfies Plugin.Object<Config>;
