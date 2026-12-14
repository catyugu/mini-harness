import type { ModelSummary } from '@mini-harness/llm';
import type { Static } from 'typebox';
import type { ModelDirectorySchema } from './shared/endpoints.ts';

export type ModelDirectory = Omit<Static<typeof ModelDirectorySchema>, 'models'> & { models: ModelSummary[] };
export type { ModelsData } from './client.ts';
export { modelRemote, ModelDirectorySchema } from './shared/endpoints.ts';
