import { isDeepStrictEqual } from 'node:util';
import { getSupportedThinkingLevels, type Credential, type CredentialStore } from '@earendil-works/pi-ai';
import { DomainError } from '@mini-harness/platform/errors';
import type { CredentialDocument, CredentialRecord } from '@mini-harness/plugin-api/credentials';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';
import type { ProviderInfo, ProviderModelDefinition } from '../shared/pi-provider.ts';
import {
  resolveModel,
  credential,
  endpoint,
  invalid,
  parseCustom,
  parseOverride,
  protocol,
  providerId,
  record,
  type ProviderConfiguration,
} from './provider-settings.ts';
import { discover, protocolOptions } from './protocols.ts';
import type { CatalogModel, CatalogProvider, ModelStorePort } from './store-api.ts';

export class ModelStore implements ModelStorePort {
  private defaults = new Set<readonly CatalogProvider[]>();
  private configuration: ProviderConfiguration = { providers: {}, builtins: {} };
  private readonly status = new Map<string, boolean>();
  private readonly checks = new Map<string, { controller: AbortController; work: Promise<void> }>();
  private readonly lifetime = new AbortController();
  private effective = new Map<string, CatalogProvider>();
  private writes: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly credentialDocument: CredentialDocument,
    configuration: ProviderConfiguration,
    private readonly editConfiguration: (
      edit: (current: ProviderConfiguration) => ProviderConfiguration,
    ) => Promise<void>,
    private readonly changed: (kind: 'catalog' | 'auth') => void = () => {},
    private readonly report: (error: unknown) => void = console.warn,
  ) {
    this.configure(configuration);
  }

  private credentialValues() {
    return Object.fromEntries(
      [...this.credentialDocument.records('llm-pi-ai')].map(([id, record]) => [id, toPiCredential(record)]),
    );
  }

  private storedCredential(id: string) {
    const record = this.credentialDocument.read(prefix + id);
    return record === undefined ? undefined : toPiCredential(record);
  }

  private writeCredential(id: string, credential: Credential | null) {
    this.credentialDocument.write(prefix + id, credential === null ? undefined : toRecord(credential));
  }

  readonly credentials: CredentialStore = {
    read: async (id) => {
      await this.writes;
      return this.storedCredential(id);
    },
    list: async () => {
      await this.writes;
      return Object.entries(this.credentialValues()).map(([providerId, { type }]) => ({ providerId, type }));
    },
    modify: (id, modify, options) =>
      this.enqueue(async () => {
        options?.signal?.throwIfAborted();
        const current = this.storedCredential(id);
        const next = await modify(current);
        options?.signal?.throwIfAborted();
        if (next === undefined) return current;
        this.writeCredential(id, next);
        return structuredClone(next);
      }),
    delete: (id, options) =>
      this.enqueue(() => {
        options?.signal?.throwIfAborted();
        this.writeCredential(id, null);
      }),
  };

  private enqueue<T>(work: () => T | Promise<T>) {
    const pending = this.writes.then(work);
    this.writes = pending.catch(() => {});
    return pending;
  }

  registerDefaults(providers: readonly CatalogProvider[]) {
    return this.enqueue(() => {
      const ids = providers.map(({ id }) => id);
      this.replaceDefaults(new Set([...this.defaults, providers]), ids);
      return async () => {
        const retired = await this.enqueue(() => {
          const checks = ids.map((id) => this.checks.get(id)?.work);
          const next = new Set(this.defaults);
          next.delete(providers);
          this.replaceDefaults(next, ids);
          return checks;
        });
        await Promise.all(retired);
      };
    });
  }

  configure(configuration: ProviderConfiguration) {
    if (isDeepStrictEqual(configuration, this.configuration)) return;
    const previous = this.configuration;
    const ids = new Set([
      ...Object.keys(previous.providers),
      ...Object.keys(previous.builtins),
      ...Object.keys(configuration.providers),
      ...Object.keys(configuration.builtins),
    ]);
    this.publishCatalog(
      configuration,
      [...ids].filter(
        (id) =>
          !isDeepStrictEqual(previous.providers[id], configuration.providers[id]) ||
          !isDeepStrictEqual(previous.builtins[id], configuration.builtins[id]),
      ),
    );
  }

  private replaceDefaults(next: typeof this.defaults, ids: string[]) {
    const providers = this.buildCatalog(this.configuration, this.defaultProviders(next));
    this.defaults = next;
    this.publishCatalog(this.configuration, ids, providers);
  }

  private defaultProviders(sources = this.defaults) {
    return new Map([...sources].flat().map((provider) => [provider.id, provider] as const));
  }

  private builtin(provider: CatalogProvider, configuration: ProviderConfiguration): CatalogProvider {
    const override = Object.hasOwn(configuration.builtins, provider.id)
      ? configuration.builtins[provider.id]
      : undefined;
    if (!override) return provider;
    const baseUrl = override.baseUrl ?? provider.baseUrl;
    const baseline = new Map(provider.models.map((model) => [model.id, model]));
    const models =
      override.models?.flatMap(({ templateId, ...model }) => {
        const template = templateId ? baseline.get(templateId) : undefined;
        // A native template removed by an adapter update cannot be resolved as an independent model.
        if (templateId ? !template : !provider.api) return [];
        return resolveModel(model, provider, template);
      }) ?? provider.models;
    return {
      ...provider,
      baseUrl,
      models: override.baseUrl ? models.map((model) => ({ ...model, baseUrl })) : models,
      ...(override.baseUrl === undefined ? {} : { endpointOverride: override.baseUrl }),
    };
  }

  private custom(
    id: string,
    { api, baseUrl, name, headers, apiKeyEnv, models }: ProviderConfiguration['providers'][string],
  ): CatalogProvider {
    const connection = { id, api, baseUrl };
    return {
      ...connection,
      name,
      canSetKey: true,
      ...(headers === undefined ? {} : { headers }),
      ...(apiKeyEnv === undefined ? {} : { apiKeyEnv }),
      models: models.map((model) => resolveModel(model, connection)),
    };
  }

  private buildCatalog(configuration: ProviderConfiguration, defaults = this.defaultProviders()) {
    return [
      ...[...defaults.values()].map((provider) => this.builtin(provider, configuration)),
      ...Object.entries(configuration.providers)
        .filter(([id]) => !defaults.has(id))
        .map(([id, config]) => this.custom(id, config)),
    ];
  }

  private publishCatalog(
    configuration: ProviderConfiguration,
    ids?: Iterable<string>,
    providers = this.buildCatalog(configuration),
  ) {
    this.effective = new Map(providers.map((provider) => [provider.id, provider]));
    this.configuration = configuration;
    for (const id of this.status.keys()) {
      if (!this.effective.has(id)) {
        this.checks.get(id)?.controller.abort();
        this.status.delete(id);
      }
    }
    this.refreshStatuses(ids ?? this.effective.keys());
    this.notify('catalog');
  }

  private refreshStatuses(ids: Iterable<string>) {
    if (this.lifetime.signal.aborted) return;
    const providers = [...ids].flatMap((id) => {
      const provider = this.effective.get(id);
      return provider ? [provider] : [];
    });
    if (!providers.length) return;
    let credentials: Readonly<Record<string, Credential>>;
    try {
      credentials = this.credentialValues();
    } catch (error) {
      this.report(new Error('Could not read authentication configuration', { cause: error }));
      for (const { id } of providers) {
        this.checks.get(id)?.controller.abort();
        this.status.set(id, false);
      }
      return;
    }
    for (const provider of providers)
      this.refreshStatus(
        provider,
        Object.hasOwn(credentials, provider.id) ? credentials[provider.id] : undefined,
      );
  }

  /** Only state changes start checks. Replacements drain their cancelled predecessor. */
  private refreshStatus(provider: CatalogProvider, credential: Credential | undefined) {
    const { id } = provider;
    const previous = this.checks.get(id);
    previous?.controller.abort();
    const check = provider.authStatus;
    if (!check) {
      this.status.set(id, Boolean(this.resolveKey(provider, credential)));
      return;
    }
    this.status.set(id, false);
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    const work = Promise.resolve()
      .then(async () => {
        await previous?.work;
        if (signal.aborted) return;
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
        let configured = false;
        try {
          const result = await check.call(provider, deadline);
          deadline.throwIfAborted();
          configured = result;
        } catch (error) {
          if (!signal.aborted)
            this.report(
              new Error(
                (deadline.aborted
                  ? 'Authentication check timed out for '
                  : 'Could not determine authentication status for ') + id,
                { cause: error },
              ),
            );
        }
        if (!signal.aborted) {
          const previous = this.status.get(id);
          this.status.set(id, configured);
          if (previous !== configured) this.notify('auth');
        }
      })
      .finally(() => {
        if (this.checks.get(id)?.controller === controller) this.checks.delete(id);
      });
    this.checks.set(id, { controller, work });
  }

  private notify(kind: 'catalog' | 'auth') {
    try {
      this.changed(kind);
    } catch (error) {
      this.report(error);
    }
  }

  list() {
    return [...this.effective.values()].flatMap(({ id: provider, models }) =>
      models.map((model) => ({
        provider,
        id: model.id,
        name: model.name,
        input: model.input,
        configured: this.status.get(provider) ?? false,
        thinkingLevels: getSupportedThinkingLevels(model),
      })),
    );
  }

  async available() {
    while (!this.lifetime.signal.aborted) {
      const pending = [...this.effective.keys()].flatMap((id) => {
        const check = this.checks.get(id);
        return check && !check.controller.signal.aborted ? [check.work] : [];
      });
      if (!pending.length) break;
      await Promise.all(pending);
    }
    return this.list();
  }

  protocols() {
    return protocolOptions();
  }

  requestModel(choice: ModelChoice) {
    const provider = this.effective.get(choice.provider);
    if (!provider) return;
    const model = provider.models.find(({ id }) => id === choice.id);
    if (model) return { provider, model };
  }

  resolve(choice: ModelChoice) {
    const selected = this.requestModel(choice);
    return (
      selected && {
        model: { provider: choice.provider, id: selected.model.id },
        capabilities: capabilities(selected.model),
      }
    );
  }

  providers(): ProviderInfo[] {
    const defaults = this.defaultProviders();
    const credentials = this.credentialValues();
    return [...this.effective.values()].map(({ id, name, canSetKey, models, baseUrl, api }) => {
      const builtin = defaults.get(id);
      const override =
        builtin && Object.hasOwn(this.configuration.builtins, id)
          ? this.configuration.builtins[id]
          : undefined;
      const custom = this.configuration.providers[id];
      const providerModels = builtin
        ? (override?.models ?? models.map((model) => ({ ...definition(model), templateId: model.id })))
        : custom?.models;
      if (!providerModels) throw new Error('Missing provider configuration: ' + id);
      return {
        id,
        name,
        configured: this.status.get(id) ?? false,
        storedCredential: Object.hasOwn(credentials, id),
        canSetKey,
        custom: !builtin,
        baseUrl,
        api,
        models: structuredClone(providerModels),
        defaultBaseUrl: builtin?.baseUrl ?? '',
        endpointCustomized: override?.baseUrl !== undefined,
        modelsCustomized: override?.models !== undefined,
      };
    });
  }

  defaultModels(id: string): ProviderModelDefinition[] {
    const builtin = this.defaultProviders().get(id);
    if (!builtin) throw new DomainError('not_found', 'Unknown built-in provider');
    return builtin.models.map((model) => ({ ...definition(model), templateId: model.id }));
  }

  private saveCredential(id: string, credential: Credential | null) {
    return this.enqueue(() => {
      this.writeCredential(id, credential);
      this.refreshStatuses([id]);
      this.notify('auth');
    });
  }

  async saveProvider(input: unknown) {
    const values = record(input);
    if (!values) throw invalid('Invalid provider configuration');
    const id = providerId(values.id);
    const key = credential(values.key);
    await this.editConfiguration((current) => {
      const builtin = this.defaultProviders().get(id);
      const next = structuredClone(current);
      if (builtin) {
        if (values.create) throw new DomainError('conflict', 'A provider with this ID already exists');
        if (key && !builtin.canSetKey) throw invalid('This provider does not accept an API key');
        const override = parseOverride(values);
        for (const model of override.models ?? []) {
          if (model.templateId && !builtin.models.some(({ id }) => id === model.templateId))
            throw invalid('Unknown native model template: ' + model.templateId);
          if (!model.templateId && !builtin.api)
            throw invalid('This built-in provider has no protocol for new models');
        }
        if (override.baseUrl !== undefined || override.models !== undefined) next.builtins[id] = override;
        else delete next.builtins[id];
      } else {
        const previous = Object.hasOwn(next.providers, id) ? next.providers[id] : undefined;
        if (values.create && previous)
          throw new DomainError('conflict', 'A provider with this ID already exists');
        if (!values.create && !previous) throw new DomainError('not_found', 'Unknown provider');
        next.providers[id] = parseCustom(id, {
          ...values,
          apiKeyEnv: previous?.apiKeyEnv,
          headers: previous?.headers,
        });
      }
      return next;
    });
    if (key) await this.saveCredential(id, { type: 'api_key', key });
    return id;
  }

  async removeProvider(input: unknown) {
    const id = providerId(record(input)?.id);
    await this.editConfiguration((current) => {
      if (!this.effective.has(id)) throw new DomainError('not_found', 'Unknown provider');
      const next = structuredClone(current);
      delete next.providers[id];
      delete next.builtins[id];
      return next;
    });
    await this.saveCredential(id, null);
    return id;
  }

  async close() {
    this.lifetime.abort();
    await this.writes;
    await Promise.all([...this.checks.values()].map(({ work }) => work));
  }

  resolveReference(ref: string) {
    return this.credentialDocument.resolve(ref);
  }

  private resolveKey(provider: CatalogProvider, stored: Credential | undefined) {
    return (
      (stored?.type === 'api_key' ? stored.key : undefined) ??
      (provider.apiKeyEnv ? this.credentialDocument.resolve(provider.apiKeyEnv) : undefined)
    );
  }

  async apiKey(provider: CatalogProvider) {
    return this.resolveKey(provider, await this.credentials.read(provider.id));
  }

  async discoverModels(input: unknown, signal: AbortSignal) {
    const values = record(input);
    if (!values) throw invalid('Invalid model discovery configuration');
    const id = values.id ? providerId(values.id) : undefined;
    const api = protocol(values.api);
    const baseUrl = endpoint(values.baseUrl);
    let key = credential(values.key);
    const provider = id ? this.effective.get(id) : undefined;
    if (!key && provider) {
      const stored = await this.credentials.read(provider.id);
      if (stored?.type === 'api_key' && stored.key) key = stored.key;
      else if (provider.baseUrl === baseUrl && provider.api === api)
        key =
          (provider.discoveryKey
            ? await provider.discoveryKey(stored, signal)
            : this.resolveKey(provider, stored)) ?? '';
    }
    return discover({ api, baseUrl }, key, signal);
  }
}

function definition({ id, name, input, contextWindow, maxTokens, reasoning }: CatalogModel) {
  return { id, name, input, contextWindow, maxTokens, reasoning };
}

function capabilities(model: CatalogModel) {
  return { ...definition(model), thinkingLevels: getSupportedThinkingLevels(model) };
}

const prefix = 'llm-pi-ai/';

function toPiCredential(record: CredentialRecord): Credential {
  if (record.kind === 'grant') return record.payload as Credential;
  return {
    type: 'api_key',
    ...(record.key === undefined ? {} : { key: record.key }),
    ...(record.env === undefined ? {} : { env: { ...record.env } }),
  };
}

function toRecord(credential: Credential): CredentialRecord {
  if (credential.type === 'api_key') {
    return {
      kind: 'api-key',
      ...(credential.key === undefined ? {} : { key: credential.key }),
      ...(credential.env === undefined ? {} : { env: { ...credential.env } }),
    };
  }
  return { kind: 'grant', payload: JSON.parse(JSON.stringify(credential)) };
}
