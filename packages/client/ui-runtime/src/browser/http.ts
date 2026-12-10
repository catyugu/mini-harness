import { Type, Check } from '@mini-harness/transport/endpoint';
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
