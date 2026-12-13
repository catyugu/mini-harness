import Type, { type Static } from 'typebox';
import { Check } from 'typebox/value';
import type { Endpoint, InputOf, OutputOf } from './endpoint.ts';

export interface Remote<E extends Remote.Endpoints = Remote.Endpoints> {
  readonly name: string;
  readonly endpoints: E;
}

export namespace Remote {
  export type Endpoints = Readonly<Record<string, Endpoint & { readonly stream?: never }>>;
  export type Client<R extends Remote> = {
    -readonly [K in keyof R['endpoints']]: (
      input: InputOf<R['endpoints'][K]>,
      signal?: AbortSignal,
    ) => Promise<OutputOf<R['endpoints'][K]>>;
  };
}

const namePattern = '^remote\\.[a-z0-9][a-z0-9._/-]*$';
export const RemoteProviderSchema = Type.Object({
  name: Type.String({ pattern: namePattern }),
  signature: Type.String(),
  provider: Type.String({ minLength: 1 }),
});
export type RemoteProvider = Static<typeof RemoteProviderSchema>;
const EndpointsSchema = Type.Record(
  Type.String({ pattern: '^[a-zA-Z][a-zA-Z0-9_]*$' }),
  Type.Object(
    {
      method: Type.Union([
        Type.Literal('GET'),
        Type.Literal('POST'),
        Type.Literal('PUT'),
        Type.Literal('PATCH'),
        Type.Literal('DELETE'),
      ]),
      path: Type.String({
        pattern:
          '^/api/(?:[a-zA-Z0-9_-]+|:[a-zA-Z][a-zA-Z0-9_]*)(?:/(?:[a-zA-Z0-9_-]+|:[a-zA-Z][a-zA-Z0-9_]*))*$',
      }),
      input: Type.Object({ type: Type.Literal('object') }),
      output: Type.Record(Type.String(), Type.Unknown()),
      status: Type.Optional(Type.Integer({ minimum: 200, maximum: 299 })),
      maxBody: Type.Optional(Type.Integer({ minimum: 1 })),
    },
    { additionalProperties: false },
  ),
);

export function defineRemoteService<const E extends Remote.Endpoints>(name: string, endpoints: E): Remote<E> {
  if (!new RegExp(namePattern).test(name)) throw new Error('Invalid remote service name: ' + name);
  readRemoteSignature(remoteSignature(endpoints));
  return Object.freeze({ name, endpoints: Object.freeze(endpoints) });
}

/** The normalized wire descriptor is internal to Transport, not a DI address. */
export function remoteSignature(endpoints: object) {
  return JSON.stringify(endpoints, (_, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, Reflect.get(value, key)]),
    );
  });
}

export function readRemoteSignature(signature: string): Remote.Endpoints {
  const endpoints: unknown = JSON.parse(signature);
  if (
    !Check(EndpointsSchema, endpoints) ||
    !Object.keys(endpoints).length ||
    remoteSignature(endpoints) !== signature
  )
    throw new Error('Invalid remote service descriptor');
  // JSON Schema is the wire representation of the same endpoint contract.
  return endpoints as unknown as Remote.Endpoints;
}
