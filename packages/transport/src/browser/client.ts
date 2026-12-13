import type { Context, Fiber } from '@catyugu/mini-harness/cordis';
import {
  Check,
  Type,
  endpointUrl,
  InvalidResponse,
  parseOutput,
  type Endpoint,
  type InputOf,
  type OutputOf,
  type RemoteContract,
  type RemoteEndpoints,
  type RemoteKey,
} from '../shared/endpoint.ts';
import type { RemoteProvider } from '../shared/client-bootstrap.ts';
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

export async function api(path: string, options: RequestInit = {}) {
  const token = sessionStorage.getItem('mini-harness-token');
  if (!token)
    throw new RemoteError(
      'missing_credential',
      'This page was opened without the instance credential. ' + recovery,
      401,
    );
  const headers = new Headers(options.headers);
  headers.set('Authorization', 'Bearer ' + token);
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

interface RemoteLease {
  readonly provider: string;
  readonly signal: AbortSignal;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    readonly [key: RemoteKey]: RemoteLease;
  }
}

export type RemoteService<E extends RemoteEndpoints> = {
  -readonly [K in keyof E]: (input: InputOf<E[K]>, signal?: AbortSignal) => Promise<OutputOf<E[K]>>;
};

/** Bind the locally imported contract to the injected provider and caller activation. */
export function remoteService<E extends RemoteEndpoints>(
  ctx: Context,
  contract: RemoteContract<E>,
): RemoteService<E> {
  const lease = ctx.get(contract.key);
  if (!lease) throw new RemoteError('unavailable', 'Remote service unavailable: ' + contract.name, 503);
  const lifetime = AbortSignal.any([ctx.fiber.signal, lease.signal]);
  const service = {} as RemoteService<E>;
  function bind<K extends keyof E & string>(name: K) {
    const endpoint = contract.endpoints[name]!;
    service[name] = (input, signal) =>
      call(endpoint, input, signal ? AbortSignal.any([lifetime, signal]) : lifetime, lease.provider);
  }
  for (const name of Object.keys(contract.endpoints) as (keyof E & string)[]) bind(name);
  return service;
}

/** Reconcile a derived projection using ordinary Cordis provider Fibers. */
export function remoteServices(ctx: Context) {
  const active = new Map<string, { provider: string; fiber: Fiber }>();
  return async (providers: readonly RemoteProvider[]) => {
    const next = new Map(providers.map(({ key, provider }) => [key, provider]));
    if (next.size !== providers.length) throw new Error('Duplicate remote provider');
    const removing: Promise<void>[] = [];
    for (const [key, current] of active) {
      if (next.get(key) === current.provider) continue;
      active.delete(key);
      removing.push(current.fiber.dispose());
    }
    await Promise.all(removing);
    for (const [key, provider] of next) {
      if (active.has(key)) continue;
      const fiber = ctx.plugin({
        provide: [key],
        apply(owner) {
          owner.provide(key, { provider, signal: owner.fiber.signal });
        },
      });
      active.set(key, { provider, fiber });
      await fiber;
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
