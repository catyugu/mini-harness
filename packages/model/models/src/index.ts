import type { Api, Model } from '@earendil-works/pi-ai';
import type { ModelSummary, ProviderModel } from '@mini-harness/llm';

import type { Static } from 'typebox';
import type { ProviderInfoSchema, ModelDirectorySchema } from './shared/endpoints.ts';

export const providerIdPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;

export type ProtocolInfo = Static<typeof ModelDirectorySchema>['protocols'][number];

export const modelDefaults = { contextWindow: 128000, maxTokens: 8192 } as const;
export const maxModelTokens = 10000000;

export function modelCapacity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= maxModelTokens;
}

/** Editable metadata with an explicit native template; absent means an independent definition. */
export type ProviderModelDefinition = Omit<ProviderModel, 'thinkingLevels'> &
  Partial<Pick<Model<Api>, 'thinkingLevelMap' | 'compat' | 'cost'>> & { templateId?: string };

export type ProviderInfo = Omit<Static<typeof ProviderInfoSchema>, 'models'> & {
  models: ProviderModelDefinition[];
};

export type ModelDirectory = Omit<Static<typeof ModelDirectorySchema>, 'models' | 'providers'> & {
  models: ModelSummary[];
  providers: ProviderInfo[];
};

export {
  modelEndpoints,
  ProviderModelSchema,
  ProviderInfoSchema,
  ModelDirectorySchema,
} from './shared/endpoints.ts';
