import type { Credential, CredentialStore } from '@earendil-works/pi-ai';
import type { CredentialDocument, CredentialRecord } from '@mini-harness/plugin-data/credentials';
import type { CatalogProvider } from './provider-api.ts';

export const credentialPrefix = 'llm-pi-ai/';

/** Serializes Pi's asynchronous credential modifications over the single document owner. */
export class PiCredentials {
  private static readonly bridges = new WeakMap<CredentialDocument, PiCredentials>();

  static for(document: CredentialDocument) {
    let bridge = this.bridges.get(document);
    if (!bridge) {
      bridge = new PiCredentials(document);
      this.bridges.set(document, bridge);
    }
    return bridge;
  }

  private writes: Promise<unknown> = Promise.resolve();
  constructor(readonly document: CredentialDocument) {}

  stored(id: string) {
    const record = this.document.read(credentialPrefix + id);
    return record === undefined ? undefined : toPiCredential(record);
  }
  readonly store: CredentialStore = {
    read: async (id) => {
      await this.writes;
      return this.stored(id);
    },
    list: async () => {
      await this.writes;
      return [...this.document.records('llm-pi-ai')].map(([providerId, value]) => ({
        providerId,
        type: toPiCredential(value).type,
      }));
    },
    modify: (id, modify, options) =>
      this.enqueue(async () => {
        options?.signal?.throwIfAborted();
        const current = this.stored(id);
        const next = await modify(current);
        options?.signal?.throwIfAborted();
        if (next === undefined) return current;
        this.document.write(credentialPrefix + id, toRecord(next));
        return structuredClone(next);
      }),
    delete: (id, options) => this.remove(id, options?.signal),
  };
  remove(id: string, signal?: AbortSignal, retained = () => false) {
    return this.enqueue(() => {
      signal?.throwIfAborted();
      // Evaluate references at the serialized write, after preceding credential operations settle.
      if (!retained()) this.document.write(credentialPrefix + id, undefined);
    });
  }
  private enqueue<T>(work: () => T | Promise<T>) {
    const pending = this.writes.then(work);
    this.writes = pending.catch(() => {});
    return pending;
  }
  async key(provider: CatalogProvider) {
    const stored = await this.store.read(provider.id);
    return (
      (stored?.type === 'api_key' ? stored.key : undefined) ??
      (provider.apiKeyEnv ? this.document.resolve(provider.apiKeyEnv) : undefined)
    );
  }
  close() {
    return this.writes;
  }
}

function toPiCredential(record: CredentialRecord): Credential {
  if (record.kind === 'grant') {
    const value = record.payload;
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !('type' in value) ||
      value.type !== 'oauth' ||
      !('refresh' in value) ||
      typeof value.refresh !== 'string' ||
      !('access' in value) ||
      typeof value.access !== 'string' ||
      !('expires' in value) ||
      typeof value.expires !== 'number' ||
      !Number.isFinite(value.expires)
    )
      throw new Error('Invalid Pi OAuth credential');
    return { ...value, type: 'oauth', refresh: value.refresh, access: value.access, expires: value.expires };
  }
  return {
    type: 'api_key',
    ...(record.key === undefined ? {} : { key: record.key }),
    ...(record.env === undefined ? {} : { env: { ...record.env } }),
  };
}
function toRecord(credential: Credential): CredentialRecord {
  if (credential.type === 'api_key')
    return {
      kind: 'api-key',
      ...(credential.key === undefined ? {} : { key: credential.key }),
      ...(credential.env === undefined ? {} : { env: { ...credential.env } }),
    };
  return { kind: 'grant', payload: JSON.parse(JSON.stringify(credential)) };
}
