import { thinkingLevels } from '@mini-harness/llm';
import { DomainError } from '@mini-harness/operation-error';
import { mapValues } from '@mini-harness/cosmokit';
import { schemaDiagnostics } from '@mini-harness/config-schema';
import { Type } from 'typebox';
import { Check } from 'typebox/value';
import { CompatSchemasByApi } from '@earendil-works/pi-ai/providers/compat-schema';
import { ProviderModelSchema, type ProviderModelDefinition } from '@mini-harness/pi-administration/shared';
import type { CatalogModel } from './pi-adapter.ts';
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

export function providerId(value: unknown, path = 'id') {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(value))
    throw invalid(
      path + ': expected a provider ID of 1–64 lowercase letters, digits or hyphens, starting with a letter',
    );
  return value;
}

export function endpoint(value: unknown, path = 'baseUrl') {
  const url = typeof value === 'string' ? URL.parse(value.trim()) : null;
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash)
    throw invalid(path + ': expected an HTTP(S) URL without credentials or a fragment');
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.href.replace(/\/$/, '');
}

export function protocol(value: unknown, path = 'api') {
  if (typeof value !== 'string' || !protocols.has(value)) throw invalid(path + ': Unsupported API protocol');
  return value;
}

export function credential(value: unknown) {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > 65536)
    throw invalid('key: expected a credential string of up to 65536 characters');
  return value.trim();
}

function modelId(value: string, path: string) {
  const id = value.trim();
  if (!id || id.length > 160) throw invalid(path + ': expected 1–160 characters');
  return id;
}

const Models = Type.Array(ProviderModelSchema);

function parseModels(value: unknown, path: string, api?: string): ProviderModelDefinition[] {
  if (!Check(Models, value)) throw invalid(schemaDiagnostics(Models, value, path));
  const seen = new Set<string>();
  return value.map((model, index) => {
    const at = path + '[' + index + ']';
    const id = modelId(model.id, at + '.id');
    if (seen.has(id)) throw invalid(at + '.id: duplicate model ID');
    seen.add(id);
    const name = model.name.trim();
    if (!name) throw invalid(at + '.name: expected a nonblank display name');
    if (api !== undefined) {
      if (Object.hasOwn(model, 'templateId')) throw invalid(at + '.templateId: not allowed on custom models');
      validateCompatibility(model, api, at);
    }
    return {
      ...model,
      id,
      name,
      ...(model.templateId === undefined
        ? {}
        : { templateId: modelId(model.templateId, at + '.templateId') }),
    };
  });
}

/** Normalize both persisted and edited definitions before replacing a working provider. */
export function parseProvider(value: unknown): ProviderConfig {
  const entry = record(value);
  if (!entry) throw invalid('providers: expected a provider object');
  const id = providerId(entry.id);
  const at = 'providers.' + id;
  if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean')
    throw invalid(at + '.enabled: expected a boolean');
  const state = { id, ...(entry.enabled === false ? { enabled: false as const } : {}) };
  const custom = Object.hasOwn(entry, 'api');
  const keys = ['id', 'enabled', 'baseUrl', 'models'];
  if (custom) keys.push('name', 'api', 'apiKeyEnv', 'headers');
  if (Object.hasOwn(entry, 'apiKey')) throw invalid(at + '.apiKey: use a credential reference');
  if (Object.keys(entry).some((key) => !keys.includes(key)))
    throw invalid(at + ': only ' + keys.join(', ') + ' are supported');
  if (!custom) {
    return {
      ...state,
      ...(entry.baseUrl === undefined || entry.baseUrl === ''
        ? {}
        : { baseUrl: endpoint(entry.baseUrl, at + '.baseUrl') }),
      ...(entry.models === undefined ? {} : { models: parseModels(entry.models, at + '.models') }),
    };
  }
  const { apiKeyEnv, name } = entry;
  if (
    apiKeyEnv !== undefined &&
    (typeof apiKeyEnv !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(apiKeyEnv))
  )
    throw invalid(at + '.apiKeyEnv: expected a credential reference');
  const headers = record(entry.headers);
  if (
    entry.headers !== undefined &&
    (!headers || Object.values(headers).some((value) => value !== null && typeof value !== 'string'))
  )
    throw invalid(at + '.headers: expected a mapping of strings or null');
  if (name !== undefined && (typeof name !== 'string' || name.length > 160))
    throw invalid(at + '.name: expected a display name of up to 160 characters');
  const api = protocol(entry.api, at + '.api');
  return {
    ...state,
    name: name?.trim() || id,
    api,
    baseUrl: endpoint(entry.baseUrl, at + '.baseUrl'),
    models: parseModels(entry.models, at + '.models', api),
    ...(apiKeyEnv === undefined ? {} : { apiKeyEnv }),
    ...(headers === undefined ? {} : { headers: headers as Record<string, string | null> }),
  };
}

export function parsePi(value: unknown): PiConfig {
  const raw = record(value);
  if (!raw) throw invalid('configuration: expected an object');
  if (Object.keys(raw).some((key) => key !== 'providers'))
    throw invalid('configuration: only providers is supported');
  const providers = record(raw.providers === undefined ? {} : raw.providers);
  if (!providers) throw invalid('providers: expected a mapping');
  return {
    providers: mapValues(providers, (value, id) => {
      const at = 'providers.' + providerId(id, 'providers');
      const item = record(value);
      if (!item) throw invalid(at + ': expected a provider object');
      if (Object.hasOwn(item, 'id')) throw invalid(at + '.id: already defined by the provider key');
      return parseProvider({ ...item, id });
    }),
  };
}

/** Independent models use the provider connection; native derivatives retain the adapter definition. */
export function resolveModel(
  model: ModelConfig,
  { id: provider, api, baseUrl }: ProviderConnection & { id: string },
  index: number,
  baseline?: CatalogModel,
): CatalogModel {
  validateCompatibility(model, baseline?.api ?? api, 'providers.' + provider + '.models[' + index + ']');
  const { thinkingLevels: levels, ...metadata } = model;
  return {
    reasoning: false,
    api,
    baseUrl,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ...baseline,
    ...metadata,
    ...(levels === undefined
      ? {}
      : {
          reasoning: Object.keys(levels).length > 0,
          thinkingLevelMap: Object.fromEntries(
            thinkingLevels
              .filter((level) => levels[level] !== null)
              .map((level) => [level, levels[level] ?? null]),
          ),
        }),
    provider,
    input: [...model.input],
  };
}

function validateCompatibility(model: ModelConfig, protocol: string, at: string) {
  if (model.compat === undefined) return;
  const schema = Object.hasOwn(CompatSchemasByApi, protocol)
    ? CompatSchemasByApi[protocol as keyof typeof CompatSchemasByApi]
    : undefined;
  if (!schema) throw invalid(at + '.compat: unsupported by this protocol');
  const compat = { ...schema, additionalProperties: false };
  if (!Check(compat, model.compat)) throw invalid(schemaDiagnostics(compat, model.compat, at + '.compat'));
}
