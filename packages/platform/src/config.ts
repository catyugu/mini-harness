import { Check } from 'typebox/value';
import type { Static, TSchema, TProperties, TObject } from 'typebox';
import type { StandardSchemaV1 } from '@standard-schema/spec';

/** A synchronous native Cordis configuration schema backed by JSON Schema. */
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
        if (
          !Check(schema, candidate) ||
          !candidate ||
          typeof candidate !== 'object' ||
          Array.isArray(candidate)
        )
          return { issues: [{ message: 'Invalid configuration' }] };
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

export function configurationFields(schema: unknown, editable = false): string[] {
  if (!schema || typeof schema !== 'object' || !('properties' in schema)) return [];
  const properties = schema.properties;
  if (!properties || typeof properties !== 'object') return [];
  return Object.entries(properties)
    .filter(
      ([, field]: [string, unknown]) =>
        field &&
        typeof field === 'object' &&
        'x-public' in field &&
        field['x-public'] === true &&
        (!editable || ('x-editable' in field && field['x-editable'] === true)),
    )
    .map(([key]) => key);
}
