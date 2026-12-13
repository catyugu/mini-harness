import { DomainError } from '@mini-harness/platform/errors';
import { Check } from 'typebox/value';
import { ThinkingLevelMapSchema, ModelCostSchema } from '@earendil-works/pi-ai/providers/model-schema';
import { CompatSchemasByApi, ProviderCompatSchema } from '@earendil-works/pi-ai/providers/compat-schema';
import { modelCapacity, providerIdPattern, type ProviderModelDefinition } from '../index.ts';
import type { CatalogModel } from './provider-api.ts';
import { protocols } from './protocols.ts';

export interface ProviderConnection {
  api: string;
  baseUrl: string;
}

type RecordValue = Record<string, unknown>;
type ModelConfig = Omit<ProviderModelDefinition, 'templateId'>;

export interface ProviderOverride {
  baseUrl?: string;
  models?: ProviderModelDefinition[];
}
export interface CustomConfig extends ProviderConnection {
  name: string;
  models: ModelConfig[];
  apiKeyEnv?: string;
  headers?: Record<string, string | null>;
}
export type ProviderConfig = { id: string; enabled?: false } & (CustomConfig | ProviderOverride);
export interface PiConfig {
  providers: Record<string, ProviderConfig>;
}

export const invalid = (message: string) => new DomainError('invalid_input', message);

export function record(value: unknown): RecordValue | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as RecordValue) : undefined;
}

export function providerId(value: unknown) {
  if (typeof value !== 'string' || !providerIdPattern.test(value)) throw invalid('Invalid provider ID');
  return value;
}

export function endpoint(value: unknown) {
  const url = typeof value === 'string' ? URL.parse(value.trim()) : null;
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash)
    throw invalid('Invalid API endpoint');
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.href.replace(/\/$/, '');
}

export function protocol(value: unknown) {
  if (typeof value !== 'string' || !protocols.has(value)) throw invalid('Unsupported API protocol');
  return value;
}

export function credential(value: unknown) {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > 65536) throw invalid('Invalid credential');
  return value.trim();
}

function modelId(value: unknown) {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id || id.length > 160) throw invalid('Enter a Model ID of up to 160 characters');
  return id;
}

function modelName(value: unknown, id: string) {
  if (value === undefined || value === '') return id;
  if (typeof value !== 'string' || value.length > 160) throw invalid('Invalid display name for ' + id);
  return value.trim() || id;
}

/** HTTP edits and persisted definitions share one complete metadata contract. */
function parseModel(entry: RecordValue): ModelConfig {
  const {
    id: rawId,
    name,
    input,
    reasoning,
    contextWindow,
    maxTokens,
    thinkingLevelMap,
    compat,
    cost,
    ...extra
  } = entry;
  const id = modelId(rawId);
  if (Object.keys(extra).length) throw invalid('Unsupported model fields for ' + id);
  if (typeof name !== 'string' || !name.trim()) throw invalid('Missing model display name for ' + id);
  if (!modelCapacity(contextWindow) || !modelCapacity(maxTokens))
    throw invalid('Invalid model token limits for ' + id);
  if (
    !Array.isArray(input) ||
    !input.length ||
    new Set(input).size !== input.length ||
    input.some((value: unknown) => value !== 'text' && value !== 'image')
  )
    throw invalid('Invalid model input modalities for ' + id);
  if (typeof reasoning !== 'boolean') throw invalid('Invalid reasoning capability for ' + id);
  if (thinkingLevelMap !== undefined && !Check(ThinkingLevelMapSchema, thinkingLevelMap))
    throw invalid('Invalid thinking level map for ' + id);
  if (compat !== undefined && !Check({ ...ProviderCompatSchema, additionalProperties: false }, compat))
    throw invalid('Invalid compatibility settings for ' + id);
  if (cost !== undefined && !Check(ModelCostSchema, cost)) throw invalid('Invalid model cost for ' + id);
  return {
    id,
    name: modelName(name, id),
    input,
    reasoning,
    contextWindow,
    maxTokens,
    ...(thinkingLevelMap === undefined
      ? {}
      : { thinkingLevelMap: thinkingLevelMap as NonNullable<ModelConfig['thinkingLevelMap']> }),
    ...(compat === undefined ? {} : { compat: compat as NonNullable<ModelConfig['compat']> }),
    ...(cost === undefined ? {} : { cost: cost as NonNullable<ModelConfig['cost']> }),
  };
}

function parseModels<T extends ModelConfig>(value: unknown, parse: (entry: RecordValue) => T): T[] {
  if (!Array.isArray(value)) throw invalid('Invalid model catalog');
  const models = value.map((raw) => {
    const entry = record(raw);
    if (!entry) throw invalid('Invalid model configuration');
    return parse(entry);
  });
  if (new Set(models.map(({ id }) => id)).size !== models.length) throw invalid('Duplicate Model ID');
  return models;
}

export function parseCustom(id: string, value: unknown): CustomConfig {
  const entry = record(value);
  if (!entry) throw invalid('Invalid provider configuration: ' + id);
  if (
    Object.hasOwn(entry, 'apiKey') ||
    (entry.apiKeyEnv !== undefined &&
      (typeof entry.apiKeyEnv !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(entry.apiKeyEnv)))
  )
    throw invalid('Provider API keys must use a credential reference: ' + id);
  const headers = record(entry.headers);
  if (
    entry.headers !== undefined &&
    (!headers || Object.values(headers).some((value) => value !== null && typeof value !== 'string'))
  )
    throw invalid('Invalid provider headers: ' + id);
  const api = protocol(entry.api);
  const models = parseModels(entry.models, parseModel);
  for (const model of models) validateCompatibility(model, api);
  return {
    name: modelName(entry.name, id),
    api,
    baseUrl: endpoint(entry.baseUrl),
    models,
    ...(entry.apiKeyEnv === undefined ? {} : { apiKeyEnv: entry.apiKeyEnv }),
    ...(headers === undefined ? {} : { headers: headers as Record<string, string | null> }),
  };
}

export function parseOverride(value: unknown): ProviderOverride {
  const entry = record(value);
  if (!entry) throw invalid('Invalid built-in provider override');
  return {
    ...(entry.baseUrl === undefined || entry.baseUrl === '' ? {} : { baseUrl: endpoint(entry.baseUrl) }),
    ...(entry.models === undefined
      ? {}
      : {
          models: parseModels(
            entry.models,
            ({ templateId, ...model }): ProviderModelDefinition => ({
              ...parseModel(model),
              ...(templateId === undefined ? {} : { templateId: modelId(templateId) }),
            }),
          ),
        }),
  };
}

/** Normalize a connection before constructing its immutable runtime generation. */
export function parseProvider(value: unknown): ProviderConfig {
  const configuration = record(value);
  if (!configuration) throw invalid('Invalid provider configuration');
  const id = providerId(configuration.id);
  const { enabled } = configuration;
  if (enabled !== undefined && typeof enabled !== 'boolean') throw invalid('Invalid provider enablement');
  const state = { id, ...(enabled === false ? { enabled: false as const } : {}) };
  if (Object.hasOwn(configuration, 'api')) {
    if (
      Object.keys(configuration).some(
        (key) =>
          !['id', 'enabled', 'name', 'api', 'baseUrl', 'models', 'apiKeyEnv', 'headers', 'apiKey'].includes(
            key,
          ),
      )
    )
      throw invalid('Unsupported custom provider configuration field');
    return { ...state, ...parseCustom(id, configuration) };
  }
  if (Object.keys(configuration).some((key) => !['id', 'enabled', 'baseUrl', 'models'].includes(key)))
    throw invalid('Unsupported built-in provider configuration field');
  return { ...state, ...parseOverride(configuration) };
}

export function parsePi(value: unknown): PiConfig {
  const raw = record(value);
  if (!raw || Object.keys(raw).some((key) => key !== 'providers')) throw invalid('Invalid Pi configuration');
  const providers = record(raw.providers === undefined ? {} : raw.providers);
  if (!providers) throw invalid('Invalid Pi provider collection');
  return {
    providers: Object.fromEntries(
      Object.entries(providers).map(([id, value]) => {
        const item = record(value);
        if (!item || Object.hasOwn(item, 'id')) throw invalid('Invalid provider configuration: ' + id);
        return [providerId(id), parseProvider({ ...item, id })];
      }),
    ),
  };
}

/** Independent models use the provider connection; native derivatives retain the adapter definition. */
export function resolveModel(
  model: ModelConfig,
  { id: provider, api, baseUrl }: ProviderConnection & { id: string },
  baseline?: CatalogModel,
): CatalogModel {
  validateCompatibility(model, baseline?.api ?? api);
  return {
    api,
    baseUrl,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ...baseline,
    ...model,
    provider,
    input: [...model.input],
  };
}

function validateCompatibility(model: ModelConfig, protocol: string) {
  if (model.compat === undefined) return;
  const schema = Object.hasOwn(CompatSchemasByApi, protocol)
    ? CompatSchemasByApi[protocol as keyof typeof CompatSchemasByApi]
    : undefined;
  if (!schema || !Check({ ...schema, additionalProperties: false }, model.compat))
    throw invalid('Unsupported compatibility settings for ' + protocol + '/' + model.id);
}
