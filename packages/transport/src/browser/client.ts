import { Service, type Context, type Fiber } from '@mini-harness/cordis';
import {
  Check,
  Type,
  endpointUrl,
  InvalidResponse,
  parseOutput,
  type Endpoint,
  type InputOf,
  type OutputOf,
  type Remote,
} from '../shared/endpoint.ts';
import {
  RemoteProviderSchema,
  readRemoteSignature,
  remoteSignature,
  type RemoteProvider,
} from '../shared/remote.ts';
import { changesEndpoint, type ProjectionNotice } from '../shared/projection-notice.ts';

/** The one instruction a browser without a live credential can act on. */
const recovery = 'Run mini-harness status in a terminal and open the address it prints.';

export class RemoteError extends Error {
  constructor(
    readonly code: string,
    readonly detail: string,
    readonly status: number,
  ) {
    super(detail);
    this.name = 'RemoteError';
  }
}
const ErrorBodySchema = Type.Object({ code: Type.Optional(Type.String()), error: Type.String() });
export class AuthenticationError extends RemoteError {
  constructor() {
    super('unauthorized', 'Session authorization expired. ' + recovery, 401);
  }
}
export function setCredential(token: string) {
  const changed = sessionStorage.getItem('mini-harness-token') !== token;
  sessionStorage.setItem('mini-harness-token', token);
  return changed;
}

// A private key per live browser context, separate from the per-instance bearer.
let clientKey: string | undefined;
export function authorizedHeaders(initial?: HeadersInit) {
  const token = sessionStorage.getItem('mini-harness-token');
  if (!token)
    throw new RemoteError(
      'missing_credential',
      'This page was opened without the instance credential. ' + recovery,
      401,
    );
  const headers = new Headers(initial);
  headers.set('Authorization', 'Bearer ' + token);
  clientKey ??= Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
  headers.set('X-Mini-Harness-Client-Key', clientKey);
  return headers;
}

export async function api(path: string, options: RequestInit = {}) {
  const headers = authorizedHeaders(options.headers);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch('/api' + path, { ...options, headers });
  if (!response.ok) {
    if (response.status === 401) throw new AuthenticationError();
    const body: unknown = await response.json().catch(() => undefined);
    if (Check(ErrorBodySchema, body))
      throw new RemoteError(body.code ?? 'http_error', body.error, response.status);
    throw new RemoteError('http_error', 'Request failed (' + response.status + ')', response.status);
  }
  return response;
}
export function wait(ms: number, signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

async function request<E extends Endpoint>(
  contract: E,
  input: InputOf<E>,
  signal?: AbortSignal,
  provider?: string,
) {
  signal?.throwIfAborted();
  const { path, body } = endpointUrl(contract, input);
  return api(path.slice(4), {
    method: contract.method,
    ...(provider === undefined ? {} : { headers: { 'X-Mini-Harness-Provider': provider } }),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(signal === undefined ? {} : { signal }),
  });
}

export async function call<E extends Endpoint>(
  contract: E,
  input: InputOf<E>,
  signal?: AbortSignal,
  provider?: string,
): Promise<OutputOf<E>> {
  const response = await request(contract, input, signal, provider);
  const text = await response.text();
  signal?.throwIfAborted();
  return decode(contract, text);
}

/** Feature-owned work is cancelled with both its caller and its plugin activation. */
export function remoteCall<E extends Endpoint>(
  ctx: Context,
  contract: E,
  input: InputOf<E>,
  signal?: AbortSignal,
) {
  return call(contract, input, signal ? AbortSignal.any([ctx.fiber.signal, signal]) : ctx.fiber.signal);
}

/** Reconcile the live service projection using ordinary Cordis provider Fibers. */
export function remoteServices(ctx: Context) {
  const active = new Map<string, { provider: string; signature: string; fiber: Fiber }>();
  return async (providers: readonly RemoteProvider[]) => {
    const next = new Map<string, { provider: RemoteProvider; endpoints: Remote.Endpoints }>();
    for (const provider of providers) {
      if (!Check(RemoteProviderSchema, provider)) throw new Error('Invalid remote provider');
      if (next.has(provider.name)) throw new Error('Duplicate remote provider: ' + provider.name);
      next.set(provider.name, { provider, endpoints: readRemoteSignature(provider.signature) });
    }
    const removing: Promise<void>[] = [];
    for (const [name, current] of active) {
      const candidate = next.get(name)?.provider;
      if (candidate?.provider === current.provider && candidate.signature === current.signature) continue;
      active.delete(name);
      removing.push(current.fiber.dispose());
    }
    await Promise.all(removing);
    for (const [
      name,
      {
        provider: { provider, signature },
        endpoints,
      },
    ] of next) {
      if (active.has(name)) continue;
      const fiber = ctx.plugin({
        provide: [name],
        apply(owner) {
          const lifetime = owner.fiber.signal;
          const service = Service.track(Object.create(null) as Remote.Client<Remote>);
          for (const [method, endpoint] of Object.entries(endpoints)) {
            Object.defineProperty(service, method, {
              enumerable: true,
              get(this: object) {
                const activation = AbortSignal.any([Service.callerSignal(this), lifetime]);
                return (input: InputOf<Endpoint>, signal?: AbortSignal) =>
                  call(
                    endpoint,
                    input,
                    signal ? AbortSignal.any([activation, signal]) : activation,
                    provider,
                  );
              },
            });
          }
          owner.reflect.provide(name, service, function (this: object) {
            // Cordis checks the candidate before committing its dependency store.
            const expected: unknown = Service.caller(this).fiber.inject[name];
            return (
              expected !== null &&
              typeof expected === 'object' &&
              'name' in expected &&
              expected.name === name &&
              'endpoints' in expected &&
              !!expected.endpoints &&
              typeof expected.endpoints === 'object' &&
              remoteSignature(expected.endpoints) === signature
            );
          });
        },
      });
      await fiber;
      active.set(name, { provider, signature, fiber });
    }
  };
}

export async function* stream<E extends Endpoint>(
  contract: E,
  input: InputOf<E>,
  signal?: AbortSignal,
  onOpen?: () => void,
): AsyncIterable<OutputOf<E>> {
  const response = await request(contract, input, signal);
  if (!response.body) throw new InvalidResponse('Missing response stream: ' + contract.path);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    onOpen?.();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) yield decode(contract, line);
    }
    if (buffer.trim()) yield decode(contract, buffer);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function decode<E extends Endpoint>(contract: E, text: string): OutputOf<E> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new InvalidResponse('Invalid JSON response: ' + contract.path);
  }
  return parseOutput(contract, value);
}

/** The transport owns the connection and retry policy; consumers own notice handling. */
export async function observeChanges(
  signal: AbortSignal,
  dispatch: (notice: ProjectionNotice) => void | Promise<void>,
  disconnected?: () => void | Promise<void>,
) {
  let backoff = 300;
  while (!signal.aborted) {
    try {
      const connectedAt = performance.now();
      for await (const event of stream(changesEndpoint, {}, signal)) await dispatch(event);
      if (performance.now() - connectedAt > 10000) backoff = 300;
    } catch (error) {
      if (signal.aborted) break;
      if (error instanceof AuthenticationError) {
        await disconnected?.();
        throw error;
      }
    }
    if (!signal.aborted) await disconnected?.();
    await wait(backoff, signal);
    backoff = Math.min(5000, backoff * 2);
  }
}
