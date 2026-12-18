import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import type { Endpoint, InputOf, OutputOf, ReadonlyData, Remote } from './shared.ts';
import type { RemoteProvider } from './shared/remote.ts';

import { DomainError, type ErrorCode } from '@mini-harness/operation-error';

/** HTTP-specific transport contracts. Capability handlers never import the server. */
export class HttpReply {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly headers: Record<string, string> = {},
  ) {}
}

export function json(res: ServerResponse, code: number, data: unknown, headers: Record<string, string> = {}) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(data));
}

export const errorStatus = {
  invalid_input: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  submission_changed: 409,
  payload_too_large: 413,
  unavailable: 503,
} satisfies Record<ErrorCode, number>;

/** An HTTP failure raised by a route handler. */
export class HttpError extends DomainError {
  readonly status = errorStatus[this.code];
}

/** Login is checked by the transport. This key survives renewal of the transport token. */
export function requestClient(headers: IncomingHttpHeaders) {
  const key = headers['x-mini-harness-client-key'];
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key))
    throw new HttpError('forbidden', 'A private client key is required');
  return key;
}

type ParameterNames<Path extends string> = Path extends `${infer Segment}/${infer Rest}`
  ? ParameterNames<Segment> | ParameterNames<Rest>
  : Path extends `:${infer Name}`
    ? Name
    : never;

export interface RouteRequest<Path extends string = string> {
  readonly url: URL;
  readonly params: Readonly<Record<string extends Path ? string : ParameterNames<Path>, string>>;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly signal: AbortSignal;
  body(max?: number): Promise<unknown>;
}

export type RouteHandler<Path extends string = string> = (
  request: RouteRequest<Path>,
) => unknown | Promise<unknown>;

export interface EndpointRequest<Output> extends RouteRequest {
  readonly stream: {
    readonly closed: Promise<void>;
    start(): void;
    send(event: ReadonlyData<Output>): void;
    end(): void;
  };
}
export type EndpointHandler<E extends Endpoint> = (
  input: InputOf<E>,
  request: EndpointRequest<OutputOf<E>>,
) => E extends { readonly stream: true }
  ? void | Promise<void>
  : ReadonlyData<OutputOf<E>> | Promise<ReadonlyData<OutputOf<E>>>;

export interface RoutePort {
  expose<E extends Remote.Endpoints>(
    contract: Remote<E>,
    handlers: { [K in keyof E]: EndpointHandler<E[K]> },
  ): () => Promise<void>;
  services(): RemoteProvider[];
  /** Owned by the calling Fiber; disposal withdraws admission and drains requests. */
  register<E extends Endpoint>(contract: E, handler: EndpointHandler<E>): () => Promise<void>;
  /** Raw HTTP is reserved for downloads, assets and other non-JSON protocols. */
  raw<Path extends string>(method: string, path: Path, handler: RouteHandler<Path>): () => Promise<void>;
  dispatch(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> | undefined;
}

/** A trusted gateway authenticates the viewer and authorizes the requested route before forwarding. */
export interface GatewayRequest {
  origin: string;
  /** Closing a device session aborts every forwarded response for it. */
  signal: AbortSignal;
}

export type UpgradeHandler = (
  request: IncomingMessage,
  socket: import('node:stream').Duplex,
  head: Buffer,
  signal: AbortSignal,
) => void | Promise<void>;

export interface NetworkPort {
  forward(request: IncomingMessage, response: ServerResponse, access: GatewayRequest): Promise<void>;
}

export interface UpgradePort {
  /** Owned by the calling Fiber; disposal closes and drains accepted upgrades. */
  register(path: string, handler: UpgradeHandler): () => Promise<void>;
  dispatch(
    path: string,
    request: IncomingMessage,
    socket: import('node:stream').Duplex,
    head: Buffer,
  ): boolean;
  close(): void;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessRoutes: RoutePort;
    harnessNetwork: NetworkPort;
    harnessUpgrades: UpgradePort;
  }
  interface Events {
    'transport/services-changed'(): void;
  }
}
