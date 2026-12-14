import type { Credential, CredentialStore } from '@earendil-works/pi-ai';
import type { CredentialPort, CredentialRecord } from '@mini-harness/plugin-data';

export const credentialPrefix = 'llm-pi-ai/';

/** Adapts the credential authority to Pi's authentication protocol. */
export class PiCredentials {
  constructor(readonly document: CredentialPort) {}

  stored(id: string) {
    const record = this.document.read(credentialPrefix + id);
    return record === undefined ? undefined : toPiCredential(record);
  }
  readonly store: CredentialStore = {
    read: async (id) => {
      await this.document.idle();
      return this.stored(id);
    },
    list: async () => {
      await this.document.idle();
      return [...this.document.records('llm-pi-ai')].map(([providerId, value]) => ({
        providerId,
        type: toPiCredential(value).type,
      }));
    },
    modify: async (id, modify, options) => {
      const record = await this.document.modify(
        credentialPrefix + id,
        async (current) => {
          const next = await modify(current === undefined ? undefined : toPiCredential(current));
          return next === undefined ? current : toRecord(next);
        },
        options?.signal,
      );
      return record === undefined ? undefined : toPiCredential(record);
    },
    delete: (id, options) => this.remove(id, options?.signal),
  };
  async remove(id: string, signal?: AbortSignal, retained = () => false) {
    await this.document.modify(
      credentialPrefix + id,
      (current) => (retained() ? current : undefined),
      signal,
    );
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
