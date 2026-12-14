import type { Api, Model } from '@earendil-works/pi-ai';
import type { ProviderModel } from '@mini-harness/llm';

import type { Static } from 'typebox';
import type { ProviderInfoSchema, ProviderDirectorySchema } from './shared/endpoints.ts';

export const providerIdPattern = /^[a-z][a-z0-9-]{0,63}$/;

export type ProtocolInfo = Static<typeof ProviderDirectorySchema>['protocols'][number];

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

export type ProviderDirectory = { providers: ProviderInfo[]; protocols: ProtocolInfo[] };

export interface ProviderAdministration {
  available(): Promise<void>;
  protocols(): ProtocolInfo[];
  providers(): ProviderInfo[];
  defaultModels(id: string): ProviderModelDefinition[];
  saveProvider(input: unknown, signal?: AbortSignal): Promise<string>;
  removeProvider(input: unknown, signal?: AbortSignal): Promise<string>;
  discoverModels(input: unknown, signal: AbortSignal): Promise<ProviderModelDefinition[]>;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessProviderAdministration: ProviderAdministration;
  }
}
