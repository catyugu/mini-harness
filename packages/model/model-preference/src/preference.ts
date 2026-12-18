import type { Plugin } from '@mini-harness/cordis';
import { Type, type Static } from 'typebox';
import { defineConfig } from '@mini-harness/config-schema';
import { entryAddress } from '@mini-harness/scopes';
import type { DeliveredInput } from '@mini-harness/input/shared';
import { ModelChoiceSchema, type ModelChoice } from '@mini-harness/llm';
export interface ModelPreference {
  recent(): ModelChoice | null;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessModelPreference: ModelPreference;
  }
  interface Events {
    'models/recent-changed'(): void;
  }
}

const schema = Type.Object({ model: Type.Union([ModelChoiceSchema, Type.Null()], { default: null }) });
type Config = Static<typeof schema>;
const Config = defineConfig(schema);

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
    });
  },
} satisfies Plugin.Object<Config>;
