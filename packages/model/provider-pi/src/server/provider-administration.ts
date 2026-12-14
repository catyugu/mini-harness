import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { DomainError } from '@mini-harness/platform/errors';
import { waitFor } from '@mini-harness/platform/wait';
import { entryAddress, scopeOf } from '@mini-harness/scopes';
import type { Context } from '@mini-harness/cordis';
import { isJsExpr } from '@mini-harness/cordis-loader';
import type { ProviderDirectory, ProviderInfo, ProviderModelDefinition } from '../index.ts';
import { credentialPrefix } from './credentials.ts';
import type { PiModels } from './pi-adapter.ts';
import { definition, providerDetails, Provider } from './provider.ts';
import {
  credential,
  endpoint,
  invalid,
  parseProvider,
  protocol,
  providerId,
  record,
  type PiConfig,
} from './provider-settings.ts';
import { discover, protocolOptions } from './protocols.ts';

interface ProviderAdministration {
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

type Generation = { provider: Provider; dispose: () => Promise<void> };
const pluginName = '@catyugu/mini-harness/provider-pi/host';

function rawProviders(raw: unknown, editable = true) {
  const config = record(raw);
  if (!config || isJsExpr(raw) || isJsExpr(config.providers)) {
    if (editable)
      throw new DomainError('conflict', 'Edit the Pi configuration expression in its source file');
    return {};
  }
  return record(config.providers) ?? {};
}

function version(value: unknown) {
  return createHash('sha256')
    .update(JSON.stringify(value ?? null))
    .digest('hex');
}

/** Provider generations belong to this activation; only changed contributions are withdrawn. */
export class ProviderCollection implements ProviderAdministration {
  private readonly generations = new Map<string, Generation>();

  constructor(
    private readonly ctx: Context,
    private readonly pi: PiModels,
  ) {}

  private get config() {
    return this.ctx.fiber.effectiveConfig as PiConfig;
  }

  private configurations(config: PiConfig) {
    const result = new Map(Object.entries(config.providers));
    // A scoped collection contributes only its explicitly configured connections.
    if (!scopeOf(this.ctx)) {
      for (const { id } of this.pi.builtin.getProviders()) if (!result.has(id)) result.set(id, { id });
    }
    return result;
  }

  async update(config: PiConfig) {
    const desired = this.configurations(config);
    // Validate every changed definition before withdrawing a working generation.
    const changed = [...desired].flatMap(([id, next]) => {
      const previous = this.generations.get(id);
      if (previous && isDeepStrictEqual(previous.provider.config, next)) return [];
      const catalog = this.pi.create(next);
      if (next.enabled === false) return [];
      return [{ id, next, catalog, adapter: this.pi.adapter(catalog) }];
    });
    const closing: Promise<void>[] = [];
    for (const [id, generation] of this.generations) {
      const next = desired.get(id);
      if (next && isDeepStrictEqual(next, generation.provider.config)) continue;
      closing.push(generation.dispose());
      this.generations.delete(id);
    }
    for (const { id, next, catalog, adapter } of changed) {
      const provider = new Provider(
        catalog,
        next,
        this.pi.credentials,
        () => {
          void this.ctx
            .parallel('models/source-changed', 'auth')
            .catch((error) => this.ctx.logger.warn(String(error)));
          void this.ctx.parallel('provider-pi/changed').catch((error) => this.ctx.logger.warn(String(error)));
        },
        (error) => this.ctx.logger.warn(String(error)),
      );
      const dispose = this.ctx.effect(() => [
        () => provider.close(),
        this.ctx.harnessModels.register(provider, adapter, -1),
      ]);
      this.generations.set(id, { provider, dispose });
    }
    await Promise.all(closing);
  }

  async directory(signal = this.ctx.fiber.signal): Promise<ProviderDirectory> {
    const lifetime = AbortSignal.any([signal, this.ctx.fiber.signal]);
    lifetime.throwIfAborted();
    const generations = [...this.generations.values()];
    await waitFor(Promise.all(generations.map(({ provider }) => provider.available())), lifetime);
    lifetime.throwIfAborted();
    if (
      generations.length !== this.generations.size ||
      generations.some((generation) => this.generations.get(generation.provider.catalog.id) !== generation)
    )
      throw new DomainError('conflict', 'Provider configuration is changing; reload the directory');
    return { providers: this.providers(), protocols: protocolOptions() };
  }

  private get entryId() {
    return entryAddress(this.ctx.fiber).id;
  }

  private providers(): ProviderInfo[] {
    const { config: committed } = this.ctx.harnessProfile.configuration(this.entryId);
    if (!isDeepStrictEqual(committed, this.ctx.fiber.rawConfig ?? {}))
      throw new DomainError('conflict', 'Provider configuration is changing; reload the directory');
    const raw = rawProviders(committed, false);
    return [...this.configurations(this.config)].map(([id, config]) => {
      const native = this.pi.native(id);
      const revision = version(raw[id]);
      const active = this.generations.get(id);
      return {
        ...providerDetails(active?.provider.catalog ?? this.pi.create(config), config, native),
        version: revision,
        enabled: Boolean(active),
        configured: active?.provider.configured ?? false,
        storedCredential: this.pi.credentials.document.read(credentialPrefix + id) !== undefined,
      };
    });
  }

  defaultModels(id: string) {
    const native = this.pi.native(id);
    if (!native) throw new DomainError('not_found', 'Unknown built-in provider');
    return native.models.map((model) => ({ ...definition(model), templateId: model.id }));
  }

  private checkVersion(values: Record<string, unknown>, raw: unknown) {
    if (typeof values.version !== 'string' || values.version !== version(raw))
      throw new DomainError('conflict', 'Configuration changed; reload before saving');
  }

  async saveProvider(input: unknown, signal?: AbortSignal) {
    const values = record(input);
    if (!values) throw invalid('Invalid provider configuration');
    const id = providerId(values.id);
    const key = credential(values.key);
    const native = this.pi.native(id);
    if (key && native && !native.canSetKey) throw invalid('This provider does not accept an API key');
    let accepted: unknown;
    await this.ctx.harnessProfile.editConfig(
      this.entryId,
      (raw) => {
        const providers = rawProviders(raw);
        const existing = this.config.providers[id];
        if (values.create) {
          if (typeof values.api !== 'string') throw invalid('A custom provider requires an API protocol');
          if (native || existing) throw new DomainError('conflict', 'A provider with this ID already exists');
        } else {
          if (!native && !existing) throw new DomainError('not_found', 'Provider not found');
          this.checkVersion(values, providers[id]);
        }
        const source = record(providers[id]) ?? {};
        const connectionEdited = ['baseUrl', 'models', 'name', 'api'].some((field) =>
          Object.hasOwn(values, field),
        );
        if (!values.create && !connectionEdited && existing?.enabled !== false) {
          accepted = providers[id];
          return raw;
        }
        if (isJsExpr(providers[id]))
          throw new DomainError('conflict', 'Edit the provider expression in its source file');
        const candidate: Record<string, unknown> = { id };
        if (connectionEdited || values.create) {
          Object.assign(candidate, { baseUrl: values.baseUrl, models: values.models });
          if (!native) Object.assign(candidate, { name: values.name, api: values.api });
        } else {
          Object.assign(candidate, existing);
          delete candidate.enabled;
        }
        if (!native && existing && 'api' in existing)
          Object.assign(candidate, { apiKeyEnv: existing.apiKeyEnv, headers: existing.headers });
        const { id: _id, ...config } = parseProvider(candidate);
        this.pi.create({ id, ...config });
        const updated = {
          ...config,
          ...(!native && source.apiKeyEnv !== undefined ? { apiKeyEnv: source.apiKeyEnv } : {}),
          ...(!native && source.headers !== undefined ? { headers: source.headers } : {}),
        };
        const next = { ...providers };
        if (Object.keys(updated).length) next[id] = updated;
        else delete next[id];
        accepted = next[id];
        return Object.keys(next).length ? { providers: next } : {};
      },
      signal,
    );
    if (key) {
      try {
        await this.pi.credentials.store.modify(
          id,
          async () => {
            const raw = this.ctx.harnessProfile.configuration(this.entryId).config;
            const current = this.config.providers[id];
            if ((!native && !current) || current?.enabled === false)
              throw new DomainError(
                'conflict',
                'The provider was removed or disabled before credentials were saved',
              );
            if (
              !isDeepStrictEqual(raw, this.ctx.fiber.rawConfig ?? {}) ||
              !isDeepStrictEqual(rawProviders(raw)[id], accepted)
            )
              throw new DomainError(
                'conflict',
                'Provider configuration is changing; reload before saving credentials',
              );
            return { type: 'api_key', key };
          },
          { ...(signal ? { signal } : {}) },
        );
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new DomainError(
          'unavailable',
          'Provider configuration was saved, but the credential update failed. Reload the provider before retrying.',
          { cause: error },
        );
      }
    }
    return id;
  }

  async removeProvider(input: unknown, signal?: AbortSignal) {
    const values = record(input);
    if (!values) throw invalid('Invalid provider removal');
    const id = providerId(values.id);
    const native = this.pi.native(id);
    await this.ctx.harnessProfile.editConfig(
      this.entryId,
      (raw) => {
        const providers = rawProviders(raw);
        if (!native && !this.config.providers[id]) throw new DomainError('not_found', 'Provider not found');
        this.checkVersion(values, providers[id]);
        if (isJsExpr(providers[id]))
          throw new DomainError('conflict', 'Edit the provider expression in its source file');
        const next = { ...providers };
        if (native) next[id] = { ...record(providers[id]), enabled: false };
        else delete next[id];
        return Object.keys(next).length ? { providers: next } : {};
      },
      signal,
    );
    if (!native) {
      try {
        await this.pi.credentials.remove(id, signal, () =>
          this.ctx.harnessProfile.entries().some(({ declaration }) => {
            if (declaration.name !== pluginName) return false;
            const config = record(declaration.config);
            if (isJsExpr(declaration.config) || isJsExpr(config?.providers)) return true;
            return Object.hasOwn(record(config?.providers) ?? {}, id);
          }),
        );
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new DomainError(
          'unavailable',
          'Provider configuration was removed, but credential cleanup failed. The stored credential was not confirmed removed.',
          { cause: error },
        );
      }
    }
    return id;
  }

  async discoverModels(input: unknown, signal: AbortSignal) {
    const values = record(input);
    if (!values) throw invalid('Invalid model discovery configuration');
    const api = protocol(values.api);
    const baseUrl = endpoint(values.baseUrl);
    let key = credential(values.key);
    const id = values.id === undefined ? undefined : providerId(values.id);
    const config = id === undefined ? undefined : this.configurations(this.config).get(id);
    const provider = config && this.pi.create(config);
    if (!key && provider) {
      const stored = await this.pi.credentials.store.read(provider.id);
      const sameConnection = provider.baseUrl === baseUrl && provider.api === api;
      if (stored?.type === 'api_key' && stored.key && (sameConnection || !this.pi.native(provider.id)))
        key = stored.key;
      else if (sameConnection) key = (await provider.discoveryKey(stored, signal)) ?? '';
    }
    return discover({ api, baseUrl }, key, signal);
  }
}
