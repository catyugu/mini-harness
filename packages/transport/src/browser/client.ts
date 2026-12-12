import type { Context } from '@catyugu/mini-harness/cordis';
import {
  Check,
  Type,
  endpointUrl,
  InvalidResponse,
  parseOutput,
  type Endpoint,
  type InputOf,
  type OutputOf,
} from '../shared/endpoint.ts';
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

async function request<E extends Endpoint>(contract: E, input: InputOf<E>, signal?: AbortSignal) {
  const { path, body } = endpointUrl(contract, input);
  return api(path.slice(4), {
    method: contract.method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(signal === undefined ? {} : { signal }),
  });
}

export async function call<E extends Endpoint>(
  contract: E,
  input: InputOf<E>,
  signal?: AbortSignal,
): Promise<OutputOf<E>> {
  const response = await request(contract, input, signal);
  return decode(contract, await response.text());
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
) {
  let backoff = 300;
  while (!signal.aborted) {
    try {
      const connectedAt = performance.now();
      for await (const event of stream(changesEndpoint, {}, signal)) await dispatch(event);
      if (performance.now() - connectedAt > 10000) backoff = 300;
    } catch (error) {
      if (signal.aborted) break;
      if (error instanceof AuthenticationError) throw error;
    }
    await wait(backoff, signal);
    backoff = Math.min(5000, backoff * 2);
  }
}
