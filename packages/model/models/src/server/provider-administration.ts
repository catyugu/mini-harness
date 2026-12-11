import { DomainError } from '@mini-harness/platform/errors';
import { entryAddress } from '@mini-harness/plugin-api/entry-address';
import { profileEntries, type ProfileEntry } from '@mini-harness/plugin-api/configuration';
import { isJsExpr, type Context } from 'mini-harness/cordis';
import type { CatalogProvider, ProviderAdministrationPort } from './provider-api.ts';
import type { PiModels } from './pi-adapter.ts';
import { definition, providerDetails, type Provider } from './provider.ts';
import {
  credential,
  endpoint,
  invalid,
  parseProvider,
  protocol,
  providerId,
  record,
  type ProviderConfig,
} from './provider-settings.ts';
import { discover, protocolOptions } from './protocols.ts';

interface DisabledProvider {
  id: string;
  entryId: string;
  catalog: CatalogProvider;
  config: ProviderConfig;
}

/** References have Entry lifetimes; this registry never participates in model selection. */
export class ProviderAdministration implements ProviderAdministrationPort {
  private readonly entries = new Map<string, { id: string; provider: Provider }>();
  constructor(
    private readonly ctx: Context,
    private readonly pi: PiModels,
  ) {}

  register(owner: Context, provider: Provider) {
    const { path } = entryAddress(owner.fiber);
    const entryId = owner.fiber.entry!.options.id;
    if (this.entries.has(entryId)) throw new DomainError('conflict', 'Provider Entry is already registered');
    owner.effect(() => {
      this.entries.set(entryId, { id: path.at(-1)!, provider });
      return () => {
        this.entries.delete(entryId);
      };
    });
  }
  async available() {
    await Promise.all([...this.entries.values()].map(({ provider }) => provider.available()));
    return [...this.entries.values()].flatMap(({ provider }) => provider.list());
  }
  protocols() {
    return protocolOptions();
  }
  private *disabled(
    entries: readonly ProfileEntry[] = this.ctx.harnessProfile.settings.plugins,
    prefix = '',
  ): Generator<DisabledProvider> {
    for (const entry of entries) {
      const entryId = prefix + entry.id;
      if (entry.group) {
        if (!entry.disabled && Array.isArray(entry.config)) yield* this.disabled(entry.config, entryId + '/');
        continue;
      }
      if (!entry.disabled || entry.name !== 'mini-harness/plugins/model-provider') continue;
      try {
        const config = parseProvider(entry.config);
        if (!this.pi.templates.has(config.id)) continue;
        yield { id: entry.id, entryId, config, catalog: this.pi.create(config) };
      } catch (error) {
        // Inactive expressions and invalid source values need their source editor.
        if (!(error instanceof DomainError)) throw error;
      }
    }
  }
  private reference(entryId: string) {
    const active = this.entries.get(entryId);
    if (active)
      return {
        id: active.id,
        catalog: active.provider.catalog,
        config: active.provider.config,
        enabled: true,
      };
    const disabled = [...this.disabled()].find((entry) => entry.entryId === entryId);
    return disabled && { ...disabled, enabled: false };
  }
  async providers(signal = AbortSignal.timeout(5000)) {
    const request = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    const active = [...this.entries].map(([entryId, { id, provider }]) =>
      provider.info(
        entryId,
        this.ctx.harnessProfile.configuration(id).version,
        this.pi.templates.get(provider.catalog.id),
        request,
      ),
    );
    const result = await Promise.all([
      ...active,
      ...[...this.disabled()].map(async ({ id, entryId, config, catalog }) => ({
        ...providerDetails(catalog, config, this.pi.templates.get(catalog.id)),
        entryId,
        version: this.ctx.harnessProfile.configuration(id).version,
        enabled: false,
        ready: false,
        keyConfigured: Boolean(await this.pi.credentials.key(catalog, request)),
        storedCredential: this.pi.credentials.stored(catalog.id) !== undefined,
      })),
    ]);
    request.throwIfAborted();
    return result;
  }
  defaultModels(id: string) {
    const native = this.pi.templates.get(id);
    if (!native) throw new DomainError('not_found', 'Unknown built-in provider');
    return native.models.map((model) => ({ ...definition(model), templateId: model.id }));
  }
  private entry(values: Record<string, unknown>) {
    const entryId = typeof values.entryId === 'string' ? values.entryId : '';
    const entry = this.reference(entryId);
    if (!entry || entry.catalog.id !== values.id)
      throw new DomainError('not_found', 'Provider Entry not found');
    if (typeof values.version !== 'string' || !values.version)
      throw invalid('Configuration version is required');
    return { ...entry, version: values.version };
  }
  async saveProvider(input: unknown, signal?: AbortSignal) {
    const values = record(input);
    if (!values) throw invalid('Invalid provider configuration');
    const id = providerId(values.id);
    const key = credential(values.key);
    const native = this.pi.templates.get(id);
    if (key && native && !native.canSetKey) throw invalid('This provider does not accept an API key');
    if (values.create) {
      if (native || [...this.entries.values()].some(({ provider }) => provider.catalog.id === id))
        throw new DomainError('conflict', 'A provider with this ID already exists');
      const config = parseProvider({
        id,
        name: values.name,
        api: values.api,
        baseUrl: values.baseUrl,
        models: values.models,
      });
      this.pi.create(config);
      await this.ctx.harnessProfile.update(
        [{ insert: [{ id: 'provider-' + id, name: 'mini-harness/plugins/model-provider', config }] }],
        signal,
      );
    } else {
      const current = this.entry(values);
      await this.ctx.harnessProfile.editConfig(
        current.id,
        (raw) => {
          if (native && !['baseUrl', 'models'].some((key) => Object.hasOwn(values, key))) return raw;
          if (isJsExpr(raw))
            throw new DomainError('conflict', 'Edit the provider expression in its source file');
          const candidate: Record<string, unknown> = { id, baseUrl: values.baseUrl, models: values.models };
          if (!native) {
            Object.assign(candidate, { name: values.name, api: values.api });
            if ('api' in current.config)
              Object.assign(candidate, {
                apiKeyEnv: current.config.apiKeyEnv,
                headers: current.config.headers,
              });
          }
          const config = parseProvider(candidate);
          this.pi.create(config);
          return {
            ...config,
            ...(!native && raw.apiKeyEnv !== undefined ? { apiKeyEnv: raw.apiKeyEnv } : {}),
            ...(!native && raw.headers !== undefined ? { headers: raw.headers } : {}),
          };
        },
        signal,
        { version: current.version, ...(!current.enabled ? { enable: true } : {}) },
      );
    }
    if (key)
      await this.pi.credentials.store.modify(id, async () => ({ type: 'api_key', key }), {
        ...(signal ? { signal } : {}),
      });
    return id;
  }
  async removeProvider(input: unknown, signal?: AbortSignal) {
    const values = record(input);
    if (!values) throw invalid('Invalid provider removal');
    const current = this.entry(values);
    await this.ctx.harnessProfile.remove([current.id], signal, current.version);
    const id = current.catalog.id;
    if (!this.pi.templates.has(id))
      await this.pi.credentials.remove(
        id,
        signal,
        () =>
          [...this.entries.values()].some(({ provider }) => provider.catalog.id === id) ||
          profileEntries(this.ctx.harnessProfile.settings.plugins).some(({ declaration }) => {
            if (declaration.id === current.id || declaration.name !== 'mini-harness/plugins/model-provider')
              return false;
            const config = record(declaration.config);
            return config?.id === id || isJsExpr(declaration.config) || isJsExpr(config?.id);
          }),
      );
    // Native removal disables an inherited Entry; custom deletion also removes an unshared credential.
    return current.catalog.id;
  }
  async discoverModels(input: unknown, signal: AbortSignal) {
    const values = record(input);
    if (!values) throw invalid('Invalid model discovery configuration');
    const api = protocol(values.api),
      baseUrl = endpoint(values.baseUrl);
    let key = credential(values.key);
    const item = typeof values.entryId === 'string' ? this.reference(values.entryId) : undefined;
    const provider = item?.catalog;
    if (provider && provider.id !== values.id) throw invalid('Provider Entry identity does not match');
    if (!key && provider) {
      const stored = await this.pi.credentials.store.read(provider.id);
      if (stored?.type === 'api_key' && stored.key) key = stored.key;
      else if (provider.baseUrl === baseUrl && provider.api === api)
        key =
          (provider.discoveryKey
            ? await provider.discoveryKey(stored, signal)
            : await this.pi.credentials.key(provider, signal)) ?? '';
    }
    return discover({ api, baseUrl }, key, signal);
  }
}
