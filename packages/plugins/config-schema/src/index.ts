import { Check, Errors } from 'typebox/value';
import * as Schema from 'typebox/schema';
import type { Static, TSchema, TProperties, TObject } from 'typebox';
import type { StandardSchemaV1 } from '@standard-schema/spec';

/** Report schema-owned field names and array indices, never input values or dictionary keys. */
export function schemaDiagnostics(schema: TSchema, value: unknown, root = ''): string {
  return [
    ...new Set(
      Errors(schema, value).flatMap((error) => {
        const { path, complete } = diagnosticPath(schema, value, error.instancePath, root);
        if (error.keyword === 'required' && complete)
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

// TypeBox owns validation and instance paths. Only project schema-owned labels onto the
// path: dictionary keys are private, and ambiguous unescaped paths stop at their container.
function diagnosticPath(schema: TSchema, value: unknown, pointer: string, path: string) {
  if (!Schema.IsSchemaObject(schema)) return { path, complete: !pointer };
  const base = Schema.Resolve.DefaultBase;
  const rootBase = new URL(Schema.IsId(schema) ? schema.$id : '.', base).href;
  let candidates: Schema.XSchema[] = [schema];
  while (pointer && value && typeof value === 'object') {
    const array = Array.isArray(value);
    const keys = array
      ? [pointer.slice(1).split('/')[0]!]
      : Object.keys(value).filter((key) => pointer === '/' + key || pointer.startsWith('/' + key + '/'));
    const [key] = keys;
    if (keys.length !== 1 || key === undefined || !Object.hasOwn(value, key)) break;

    // Logical branches contribute possible shapes, not validation results.
    const shapes = new Set(candidates);
    const next: Schema.XSchema[] = [];
    let named = false;
    let dynamic = false;
    for (const shape of shapes) {
      if (!Schema.IsSchemaObject(shape)) continue;
      if (Schema.IsAllOf(shape)) shape.allOf.forEach((part) => shapes.add(part));
      if (Schema.IsAnyOf(shape)) shape.anyOf.forEach((part) => shapes.add(part));
      if (Schema.IsOneOf(shape)) shape.oneOf.forEach((part) => shapes.add(part));
      if (Schema.IsThen(shape)) shapes.add(shape.then);
      if (Schema.IsElse(shape)) shapes.add(shape.else);
      if (
        Schema.IsRef(shape) &&
        !Schema.IsId(shape) &&
        Schema.Resolve.Base(schema, base, shape) === rootBase
      ) {
        const ref = Schema.Resolve.Ref({}, schema, base, shape.$ref);
        if (ref !== undefined) shapes.add(ref);
      }

      if (array) {
        const index = Number(key);
        if (Schema.IsPrefixItems(shape) && index < shape.prefixItems.length)
          next.push(shape.prefixItems[index]!);
        else if (Schema.IsItems(shape)) {
          const item = Array.isArray(shape.items) ? shape.items[index] : shape.items;
          if (item !== undefined) next.push(item);
        }
      } else if (Schema.IsProperties(shape) && Object.hasOwn(shape.properties, key)) {
        named = true;
        next.push(shape.properties[key]!);
      } else {
        const fields = Schema.IsPatternProperties(shape)
          ? Object.entries(shape.patternProperties)
              .filter(([pattern]) => new RegExp(pattern, 'u').test(key))
              .map(([, field]) => field)
          : [];
        if (!fields.length && Schema.IsAdditionalProperties(shape)) fields.push(shape.additionalProperties);
        const children = fields.filter(Schema.IsSchemaObject);
        if (children.length) {
          dynamic = true;
          next.push(...children);
        }
      }
    }
    if (!next.length) break;
    if (array && /^\d+$/.test(key)) path += '[' + key + ']';
    else if (named && !dynamic) path += (path ? '.' : '') + key;
    else path += '[*]';
    pointer = pointer.slice(key.length + 1);
    value = (value as Record<string, unknown>)[key];
    candidates = next;
  }
  return { path, complete: !pointer };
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
