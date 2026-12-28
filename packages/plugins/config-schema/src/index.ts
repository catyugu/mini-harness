import { Check, Errors } from 'typebox/value';
import type { Static, TSchema, TProperties, TObject } from 'typebox';
import type { StandardSchemaV1 } from '@standard-schema/spec';

/** Report schema-owned field names and array indices, never input values or dictionary keys. */
export function schemaDiagnostics(schema: TSchema, value: unknown, root = ''): string {
  return [
    ...new Set(
      Errors(schema, value).flatMap((error) => {
        let path = root;
        const input = error.instancePath.split('/');
        let depth = 0;
        for (const step of error.schemaPath.matchAll(
          /\/(?:properties\/([^/]+)|(items)|((?:additional|pattern)Properties))(?=\/|$)/g,
        )) {
          if (step[3]) break;
          depth++;
          if (step[1]) path += (path ? '.' : '') + step[1];
          else if (/^\d+$/.test(input[depth] ?? '')) path += '[' + input[depth] + ']';
        }
        if (error.keyword === 'required')
          return error.params.requiredProperties.map((key) => (path ? path + '.' : '') + key + ': required');
        const message =
          error.keyword === '~refine' || error.keyword === 'propertyNames'
            ? 'constraint not satisfied'
            : error.message;
        return [(path || 'value') + ': ' + message];
      }),
    ),
  ].join('; ');
}

/**
 * Validate plugin configuration before activation. Top-level fields are private by default.
 * `x-public: true` exposes the entire field; editing also requires `x-editable: true`.
 * `x-config-target` restricts edits to home or profile. Omit it to allow either layer.
 */
export function defineConfig<S extends TSchema>(
  schema: S,
  refine?: (config: Readonly<Static<S>>) => string | undefined,
): StandardSchemaV1<unknown, Static<S>> & { jsonSchema: S } {
  return {
    jsonSchema: schema,
    '~standard': {
      version: 1,
      vendor: 'mini-harness',
      validate(value) {
        const candidate = configDefaults(schema, structuredClone(value ?? {}));
        if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate))
          return { issues: [{ message: 'Configuration must be an object' }] };
        if (!Check(schema, candidate)) return { issues: [{ message: schemaDiagnostics(schema, candidate) }] };
        const config = candidate as Static<S>;
        const issue = refine?.(config);
        return issue ? { issues: [{ message: issue }] } : { value: config };
      },
    },
  };
}

function configDefaults(schema: Record<string, any>, value: any): any {
  if (value === undefined && Object.hasOwn(schema, 'default')) value = structuredClone(schema.default);
  if (schema.type === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, property] of Object.entries(schema.properties ?? {})) {
      if (!property || typeof property !== 'object' || Array.isArray(property))
        throw new Error('Invalid plugin config property');
      const item = configDefaults(
        property as Record<string, unknown>,
        Object.hasOwn(value, key) ? value[key] : undefined,
      );
      if (item !== undefined)
        Object.defineProperty(value, key, {
          value: item,
          enumerable: true,
          writable: true,
          configurable: true,
        });
    }
  }
  return value;
}

/** The schema owns both publication and editability; private fields are never mirrored. */
export function publicConfigSchema<P extends TProperties>(schema: TObject<P>): TObject<P> {
  const properties = { ...schema.properties };
  for (const key in properties)
    properties[key] = Object.assign({}, properties[key], { 'x-public': true, 'x-editable': true });
  return { ...schema, properties };
}

export function configurationFields(config: StandardSchemaV1 | undefined) {
  const schema = config && 'jsonSchema' in config ? config.jsonSchema : undefined;
  if (!schema || typeof schema !== 'object' || !('properties' in schema)) return;
  const properties = schema.properties;
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return;
  const target = 'x-config-target' in schema ? schema['x-config-target'] : undefined;
  if (target !== undefined && target !== 'home' && target !== 'profile')
    throw new Error('Invalid configuration target');
  const publicFields = new Map<string, Record<string, unknown>>();
  for (const [name, field] of Object.entries(properties)) {
    if (field?.['x-public'] !== true) continue;
    publicFields.set(name, field);
  }
  return { publicFields, target } as const;
}
