export type CredentialRecord =
  | { kind: 'api-key'; key?: string; env?: Record<string, string> }
  | { kind: 'grant'; payload: unknown };

/** Shared credential authority; modifications of the same record are serialized before publication. */
export interface CredentialPort {
  resolve(ref: string): string | undefined;
  records(scope: string): ReadonlyMap<string, CredentialRecord>;
  read(key: string): CredentialRecord | undefined;
  subscribe(listener: (key: string) => void): () => void;
  /** Return the current record unchanged to retain it, or undefined to remove it. */
  modify(
    key: string,
    update: (
      current: CredentialRecord | undefined,
    ) => CredentialRecord | undefined | Promise<CredentialRecord | undefined>,
    signal?: AbortSignal,
  ): Promise<CredentialRecord | undefined>;
  idle(): Promise<void>;
}

export interface PluginData {
  read<T>(name: string, fallback: T): T;
  write(name: string, value: unknown): void;
  remove(name: string): void;
}

export interface PluginSecrets {
  read(name: string): string | undefined;
  write(name: string, value: string): Promise<void>;
  remove(name: string): Promise<void>;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessCredentials: CredentialPort;
    harnessPluginData: PluginData;
    harnessPluginSecrets: PluginSecrets;
  }
}
