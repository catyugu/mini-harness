import { Check, Errors } from 'typebox/value';
import * as Schema from 'typebox/schema';
import type { Static, TSchema, TProperties, TObject } from 'typebox';
import type { StandardSchemaV1 } from '@standard-schema/spec';

/** Report schema-owned field names and array indices, never input values or dictionary keys. */
export function schemaDiagnostics(schema: TSchema, value: unknown, root = ''): string {
  const messages = new Set<string>();
  for (const error of Errors(schema, value)) {
    const { path, complete } = diagnosticPath(schema, value, error.instancePath, root);
    if (error.keyword === 'required' && complete) {
      for (const key of error.params.requiredProperties)
        messages.add((path ? path + '.' : '') + key + ': required');
      continue;
    }
    const message =
      error.keyword === '~refine' || error.keyword === 'propertyNames'
        ? 'constraint not satisfied'
        : error.message;
    messages.add((path || 'value') + ': ' + message);
  }
  return [...messages].join('; ');
}

// Follow one known shape. Ambiguous keys and alternative schemas stop at the safe parent.
function diagnosticPath(schema: TSchema, value: unknown, pointer: string, path: string) {
  let shape: Schema.XSchema | undefined = schema;
  while (pointer && value && typeof value === 'object' && Schema.IsSchemaObject(shape)) {
    if (Schema.IsAllOf(shape) && shape.allOf.length === 1) shape = shape.allOf[0];
    if (Schema.IsSchemaObject(shape) && Schema.IsRef(shape)) {
      const name: string | undefined = /^#\/\$defs\/([\w.-]+)$/.exec(shape.$ref)?.[1];
      if (!name || !Schema.IsDefs(schema) || !Object.hasOwn(schema.$defs, name)) break;
      shape = schema.$defs[name];
    }
    if (!Schema.IsSchemaObject(shape)) break;

    const array = Array.isArray(value);
    const keys = array
      ? [pointer.slice(1).split('/')[0]!]
      : Object.keys(value).filter((key) => pointer === '/' + key || pointer.startsWith('/' + key + '/'));
    const [key] = keys;
    if (keys.length !== 1 || key === undefined || !Object.hasOwn(value, key)) break;
    if (array) {
      if (!/^(0|[1-9]\d*)$/.test(key)) break;
      const items: Schema.XSchema | Schema.XSchema[] | undefined = Schema.IsItems(shape)
        ? shape.items
        : undefined;
      shape =
        (Schema.IsPrefixItems(shape) ? shape.prefixItems[Number(key)] : undefined) ??
        (Array.isArray(items) ? items[Number(key)] : items);
      path += '[' + key + ']';
    } else if (Schema.IsProperties(shape) && Object.hasOwn(shape.properties, key)) {
      shape = shape.properties[key];
      path += (path ? '.' : '') + key;
    } else {
      const fields = Schema.IsPatternProperties(shape)
        ? Object.entries(shape.patternProperties).filter(([pattern]) => new RegExp(pattern, 'u').test(key))
        : [];
      if (fields.length > 1) break;
      shape =
        fields[0]?.[1] ?? (Schema.IsAdditionalProperties(shape) ? shape.additionalProperties : undefined);
      if (!Schema.IsSchemaObject(shape)) break;
      path += '[*]';
    }
    pointer = pointer.slice(key.length + 1);
    value = (value as Record<string, unknown>)[key];
  }
  return { path, complete: !pointer };
}

export interface ConfigDefinition<S extends TSchema> extends StandardSchemaV1<unknown, Static<S>> {
  jsonSchema: S;
}

/**
 * Validate plugin configuration before activation. Top-level fields are private by default.
 * `x-public: true` exposes the entire field; editing also requires `x-editable: true`.
 * `x-config-target` restricts edits to home or profile. Omit it to allow either layer.
 */
export function defineConfig<S extends TSchema>(
  schema: S,
  refine?: (config: Readonly<Static<S>>) => string | undefined,
): ConfigDefinition<S> {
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
