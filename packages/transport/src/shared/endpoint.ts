import Type, { type Static, type TObject, type TSchema } from 'typebox';
import { Check, Convert } from 'typebox/value';

export { Type, Check };
export type { Static, TObject, TSchema };

export interface Endpoint<Input extends TObject = TObject, Output extends TSchema = TSchema> {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly input: Input;
  readonly output: Output;
  readonly status?: number;
  readonly maxBody?: number;
  readonly stream?: true;
}

export type InputOf<E extends Endpoint> = Static<E['input']>;
export type OutputOf<E extends Endpoint> = Static<E['output']>;
export type ReadonlyData<T> = T extends readonly (infer Item)[]
  ? readonly ReadonlyData<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: ReadonlyData<T[Key]> }
    : T;

/** One declaration owns routing, boundary validation and both caller and handler types. */
export function endpoint<const E extends Endpoint>(value: E): E {
  return value;
}

export function queryInput(contract: Endpoint, query: URLSearchParams): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const name of new Set(query.keys())) {
    const schema = Object.hasOwn(contract.input.properties, name)
      ? contract.input.properties[name]
      : undefined;
    const value = Type.IsArray(schema) ? query.getAll(name) : query.get(name);
    Object.defineProperty(input, name, { value: schema ? Convert(schema, value) : value, enumerable: true });
  }
  return input;
}

export function endpointUrl(contract: Endpoint, input: object) {
  const values = new Map(Object.entries(input));
  const path = contract.path.replace(/:([a-zA-Z][a-zA-Z0-9_]*)/g, (_, name: string) => {
    const value: unknown = values.get(name);
    if (typeof value !== 'string') throw new Error('Missing endpoint path parameter: ' + name);
    values.delete(name);
    return encodeURIComponent(value);
  });
  if (contract.method !== 'GET') return { path, body: Object.fromEntries(values) };
  const query = new URLSearchParams();
  for (const [name, value] of values) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) query.append(name, String(item));
  }
  return { path: path + (query.size ? '?' + query.toString() : '') };
}

export class InvalidResponse extends Error {
  readonly code = 'invalid_response';
}

export function parseOutput<E extends Endpoint>(contract: E, value: unknown): OutputOf<E> {
  if (!Check<E['output']>(contract.output, value))
    throw new InvalidResponse('Invalid endpoint response: ' + contract.path);
  return value;
}

export type RemoteKey = `remote:${string}`;
export type RemoteEndpoints = Readonly<Record<string, Endpoint & { readonly stream?: never }>>;
export interface RemoteContract<E extends RemoteEndpoints = RemoteEndpoints> {
  readonly name: string;
  readonly key: RemoteKey;
  readonly endpoints: E;
}

/** The versioned name and exact normalized wire contract determine DI compatibility. */
export function defineRemoteService<const E extends RemoteEndpoints>(
  name: string,
  endpoints: E,
): RemoteContract<E> {
  if (!/^[a-z0-9@/_-]+(?:\.[a-z0-9@/_-]+)*:[0-9]+$/.test(name) || !Object.keys(endpoints).length)
    throw new Error('Expected a namespaced, versioned, nonempty remote service');
  const signature = JSON.stringify(endpoints, (_, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, Reflect.get(value, key)]),
    );
  });
  return Object.freeze({
    name,
    key: `remote:${name}:${signature}` as const,
    endpoints: Object.freeze(endpoints),
  });
}
