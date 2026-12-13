import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  Endpoint,
  InputOf,
  OutputOf,
  ReadonlyData,
  RemoteContract,
  RemoteEndpoints,
} from './shared/endpoint.ts';
import type { ProjectionPort } from './projections.ts';

import { DomainError, type ErrorCode } from '@mini-harness/platform/errors';

export const errorStatus = {
  invalid_input: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  unavailable: 503,
} satisfies Record<ErrorCode, number>;

/** An HTTP failure raised by a route handler. */
export class HttpError extends DomainError {
  readonly status = errorStatus[this.code];
}

/** HTTP-specific transport contracts. Capability handlers never import the server. */
export class HttpReply {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly headers: Record<string, string> = {},
  ) {}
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

export type RemoteHandlers<E extends RemoteEndpoints> = { [K in keyof E]: EndpointHandler<E[K]> };

export interface RoutePort {
  expose<E extends RemoteEndpoints>(
    contract: RemoteContract<E>,
    handlers: RemoteHandlers<E>,
  ): () => Promise<void>;
  services(): import('./shared/client-bootstrap.ts').RemoteProvider[];
  /** Owned by the calling Fiber; disposal withdraws admission and drains requests. */
  register<E extends Endpoint>(contract: E, handler: EndpointHandler<E>): () => Promise<void>;
  /** Raw HTTP is reserved for downloads, assets and other non-JSON protocols. */
  raw<Path extends string>(method: string, path: Path, handler: RouteHandler<Path>): () => Promise<void>;
  dispatch(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> | undefined;
}
declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessRoutes: RoutePort;
    harnessChanges: ProjectionPort;
  }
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

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessNetwork: NetworkPort;
  }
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

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessUpgrades: UpgradePort;
  }
}

declare module '@catyugu/mini-harness/cordis' {
  interface Events {
    'transport/services-changed'(): void;
  }
}
