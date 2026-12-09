import type { Plugin } from 'mini-harness/cordis';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { entryAddress } from '@mini-harness/plugin-api/entry-address';
import type { AcceptedInput } from '@mini-harness/input/message';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';

interface Config {
  model: ModelChoice | null;
}

const Config: StandardSchemaV1<unknown, Config> = {
  '~standard': {
    version: 1,
    vendor: 'mini-harness',
    validate(value) {
      const model = (value as Partial<Config>)?.model ?? null;
      if (
        model !== null &&
        (typeof model.provider !== 'string' || !model.provider || typeof model.id !== 'string' || !model.id)
      )
        return { issues: [{ message: 'Invalid default model selection' }] };
      return { value: { model } };
    },
  },
};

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
    ctx.on('runs/input-accepted', ({ source, requestedModel, model }: AcceptedInput) => {
      if (source !== 'user' || !requestedModel || !model || !ctx.harnessModels.resolve(model)) return;
      return ctx.harnessProfile
        .editConfig(path.at(-1)!, (raw) => ({ ...raw, model }))
        .catch((error) => ctx.logger.warn('Could not save recent model: %s', String(error)));
    });
    ctx.provide('harnessModelPreference', {
      recent: () => {
        const model = current();
        return model && ctx.harnessModels.resolve(model) ? { ...model } : null;
      },
    });
  },
} satisfies Plugin.Object<Config>;
