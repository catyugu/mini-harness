import type { CredentialDocument } from './credentials.ts';

export interface PluginData {
  read<T>(name: string, fallback: T): T;
  write(name: string, value: unknown): void;
  remove(name: string): void;
}

export interface PluginSecrets {
  read(name: string): string | undefined;
  write(name: string, value: string): void;
  remove(name: string): void;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessCredentials: CredentialDocument;
    harnessPluginData: PluginData;
    harnessPluginSecrets: PluginSecrets;
  }
}
