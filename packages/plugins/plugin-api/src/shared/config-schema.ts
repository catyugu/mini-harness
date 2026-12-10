import type { TProperties, TObject } from 'typebox';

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
