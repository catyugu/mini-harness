import type { ProviderDirectory, ProviderModelDefinition } from './shared.ts';

export interface ProviderAdministration {
  directory(signal?: AbortSignal): Promise<ProviderDirectory>;
  defaultModels(id: string): ProviderModelDefinition[];
  saveProvider(input: unknown, signal?: AbortSignal): Promise<string>;
  removeProvider(input: unknown, signal?: AbortSignal): Promise<string>;
  discoverModels(input: unknown, signal: AbortSignal): Promise<ProviderModelDefinition[]>;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessProviderAdministration: ProviderAdministration;
  }
  interface Events {
    'provider-pi/changed'(): void;
  }
}
