import { isDeepStrictEqual } from 'node:util';
import { DomainError } from '@mini-harness/platform/errors';
import { resolveModule } from '@mini-harness/platform/modules';
import type { ProfileConfiguration, ProfileEntry } from '@mini-harness/plugin-api/configuration';
import { resolveConfig, type Plugin } from 'mini-harness/cordis';

type Schema = NonNullable<Plugin.Base['Config']>;
type Validated = { schema: Schema; values: Record<string, unknown> } | { error: unknown };

function sameConfiguration(left: ProfileEntry, right: ProfileEntry) {
  return (
    left.configSchema === right.configSchema &&
    left.configSchemaSource === right.configSchemaSource &&
    isDeepStrictEqual(left.config, right.config)
  );
}

function isSchema(value: unknown): value is Schema {
  if (!value || typeof value !== 'object' || !('~standard' in value)) return false;
  const standard = value['~standard'];
  return (
    !!standard &&
    typeof standard === 'object' &&
    'version' in standard &&
    standard.version === 1 &&
    'validate' in standard &&
    typeof standard.validate === 'function'
  );
}

async function validateConfig(entry: ProfileEntry, specifier: string): Promise<Validated> {
  const url = resolveModule(specifier, entry.configSchemaSource);
  if (!url.startsWith('file:')) throw new Error('Browser configuration schema must be a local ESM module');
  const schema: unknown = (await import(url)).default;
  if (!isSchema(schema)) throw new Error('Expected a default Standard Schema export');
  const values: unknown = resolveConfig(schema, structuredClone(entry.config ?? {}));
  if (!values || typeof values !== 'object' || Array.isArray(values))
    throw new Error('Browser configuration must resolve to an object');
  return { schema, values: Object.fromEntries(Object.entries(values)) };
}

export function browserConfiguration() {
  let results = new Map<string, { entry: ProfileEntry; result: Validated }>();

  function find(entry: ProfileEntry) {
    const checked = results.get(entry.id);
    if (checked && sameConfiguration(entry, checked.entry)) return checked.result;
  }

  async function validate(candidate: ProfileConfiguration, previous?: ProfileConfiguration) {
    const before = new Map(previous?.plugins.map((entry) => [entry.id, entry]));
    const next = new Map<string, { entry: ProfileEntry; result: Validated }>();
    for (const entry of candidate.plugins) {
      const { id, module, disabled, configSchema } = entry;
      if (disabled || module || !configSchema) continue;
      let result: Validated;
      try {
        result = await validateConfig(entry, configSchema);
      } catch (error) {
        const old = before.get(id);
        if (previous && (!old || old.disabled || !sameConfiguration(old, entry))) {
          throw new DomainError(
            'invalid_input',
            'Invalid browser configuration for ' + id + ': ' + String(error),
            {
              cause: error,
            },
          );
        }
        result = { error };
      }
      next.set(id, { entry, result });
    }
    results = next;
  }

  return {
    validate,
    resolve(entry: ProfileEntry): Record<string, unknown> {
      if (!entry.configSchema) return entry.config ?? {};
      const result = find(entry);
      if (!result) throw new Error('Browser configuration schema is unavailable');
      if ('error' in result) throw result.error;
      return result.values;
    },
    schema(entry: ProfileEntry) {
      const result = find(entry);
      return result && 'schema' in result ? result.schema : undefined;
    },
  };
}
