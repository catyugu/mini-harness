import { randomUUID } from 'node:crypto';
import { FiberState, Service, type Context, type Fiber } from '@mini-harness/cordis';
import { METHODS, type IncomingMessage, type ServerResponse } from 'node:http';
import { RequestWork } from './request-work.ts';
import {
  HttpError,
  HttpReply,
  type EndpointHandler,
  type RouteHandler,
  type RoutePort,
} from '@mini-harness/transport';
import { json } from '@mini-harness/transport';
import {
  RemoteProviderSchema,
  remoteSignature,
  readRemoteSignature,
  type RemoteProvider,
} from '@mini-harness/transport/shared';
import { Check } from 'typebox/value';
import { queryInput, type Endpoint, type Remote } from '@mini-harness/transport/shared';

function eventStream(res: ServerResponse) {
  function start() {
    if (res.headersSent || res.destroyed) return;
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.flushHeaders();
    const heartbeat = setInterval(() => {
      if (!res.destroyed) res.write('\n');
    }, 15000);
    heartbeat.unref();
    res.once('close', () => clearInterval(heartbeat));
  }
  return {
    closed: new Promise<void>((resolve) => res.once('close', resolve)),
    start,
    send(event: unknown) {
      if (res.destroyed || res.writableEnded) return;
      if (res.writableLength > 1024 * 1024) {
        res.destroy();
        return;
      }
      start();
      res.write(JSON.stringify(event) + '\n');
    },
  };
}

function requestBody(req: IncomingMessage, signal: AbortSignal, max = 1024 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;

    const clear = () => {
      req.off('data', receive).off('end', finish).off('error', fail);
      signal.removeEventListener('abort', cancel);
    };
    const fail = (error: Error) => {
      clear();
      reject(error);
    };
    const cancel = () => {
      fail(signal.reason);
      req.resume();
    };
    const receive = (data: Buffer) => {
      size += data.length;
      if (size > max) {
        fail(new HttpError('payload_too_large', 'Request too large'));
        req.resume();
        return;
      }
      chunks.push(data);
    };
    const finish = () => {
      clear();
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new HttpError('invalid_input', 'Malformed JSON'));
      }
    };

    if (signal.aborted) {
      cancel();
      return;
    }
    signal.addEventListener('abort', cancel, { once: true });
    req.on('data', receive).once('end', finish).once('error', fail);
  });
}

type Registration = {
  pattern: RegExp;
  parameterized: boolean;
  handler: RouteHandler;
  owner: Fiber;
  lifetime: AbortSignal;
  service?: RemoteProvider;
};

function active(route: Registration) {
  return !route.lifetime.aborted && (!route.service || route.owner.state === FiberState.ACTIVE);
}

export class RouteRegistry implements RoutePort {
  private readonly admission = new AbortController();
  private readonly routes = new Map<string, Registration>();

  constructor(private readonly work: RequestWork) {}

  register<E extends Endpoint>(contract: E, handler: EndpointHandler<E>) {
    return this.raw(contract.method, contract.path, this.handler(contract, handler));
  }

  private handler<E extends Endpoint>(contract: E, handler: EndpointHandler<E>): RouteHandler {
    return async (request) => {
      const fields =
        contract.method === 'GET'
          ? queryInput(contract, request.url.searchParams)
          : await request.body(contract.maxBody);
      if (!fields || typeof fields !== 'object' || Array.isArray(fields))
        throw new HttpError('invalid_input', 'Expected a request object');
      const input = { ...fields, ...request.params };
      if (!Check<E['input']>(contract.input, input))
        throw new HttpError('invalid_input', 'Invalid request: ' + contract.path);
      const wire = eventStream(request.response);
      const output = await handler(input, {
        ...request,
        stream: {
          ...wire,
          send(event) {
            if (!Check(contract.output, event)) throw new Error('Invalid stream response: ' + contract.path);
            wire.send(event);
          },
          end: () => request.response.end(),
        },
      });
      if (contract.stream) return;
      if (!Check(contract.output, output)) throw new Error('Invalid response: ' + contract.path);
      return new HttpReply(contract.status ?? 200, output);
    };
  }

  expose<E extends Remote.Endpoints>(
    contract: Remote<E>,
    handlers: { [K in keyof E]: EndpointHandler<E[K]> },
  ) {
    const caller = Service.caller(this);
    const names = Object.keys(contract.endpoints) as (keyof E & string)[];
    if (
      !names.length ||
      names.length !== Object.keys(handlers).length ||
      names.some((name) => !Object.hasOwn(handlers, name) || typeof handlers[name] !== 'function')
    )
      throw new Error('Incomplete remote service: ' + contract.name);
    const signature = remoteSignature(contract.endpoints);
    readRemoteSignature(signature);
    const service = { name: contract.name, signature, provider: randomUUID() };
    if (!Check(RemoteProviderSchema, service))
      throw new Error('Invalid remote service name: ' + contract.name);
    const registrations = names.map((name) => {
      const endpoint = contract.endpoints[name]!;
      return this.registration(
        caller,
        endpoint.method,
        endpoint.path,
        this.handler(endpoint, handlers[name]!),
        service,
      );
    });
    return this.install(caller, registrations);
  }

  raw<Path extends string>(method: string, path: Path, handler: RouteHandler<Path>) {
    const caller = Service.caller(this);
    return this.install(caller, [this.registration(caller, method, path, handler)]);
  }

  private registration<Path extends string>(
    caller: Context,
    method: string,
    path: Path,
    handler: RouteHandler<Path>,
    service?: Registration['service'],
  ): [string, Registration] {
    if (!METHODS.includes(method) || !/^\/[a-zA-Z0-9_:/-]+$/.test(path))
      throw new Error('Invalid route: ' + method + ' ' + path);
    const key = method + ' ' + path;
    const parts = path
      .split('/')
      .slice(1)
      .map((segment) => {
        if (segment.startsWith(':')) {
          if (!/^:[a-zA-Z][a-zA-Z0-9_]*$/.test(segment)) throw new Error('Invalid route parameter');
          return '(?<' + segment.slice(1) + '>[^/]+)';
        }
        if (!/^[a-zA-Z0-9_-]+$/.test(segment)) throw new Error('Invalid route segment');
        return segment;
      });
    return [
      key,
      {
        pattern: new RegExp('^/' + parts.join('/') + '$'),
        parameterized: path.includes(':'),
        // The compiled pattern guarantees the named parameters of this route.
        handler: handler as RouteHandler,
        owner: caller.fiber,
        lifetime: caller.fiber.signal,
        ...(service === undefined ? {} : { service }),
      },
    ];
  }

  private install(caller: Context, registrations: [string, Registration][]) {
    return caller.effect(() => {
      this.admission.signal.throwIfAborted();
      const keys = new Set<string>();
      for (const [key] of registrations) {
        if (keys.has(key) || this.routes.has(key)) throw new Error('Duplicate route: ' + key);
        keys.add(key);
      }
      const service = registrations[0]?.[1].service;
      if (service && [...this.routes.values()].some((route) => route.service?.name === service.name))
        throw new Error('Duplicate remote service: ' + service.name);
      for (const [key, route] of registrations) this.routes.set(key, route);
      if (service) caller.emit('transport/services-changed');
      return async () => {
        for (const [key] of registrations) this.routes.delete(key);
        if (service) caller.emit('transport/services-changed');
        await Promise.all(
          registrations.map(([, route]) =>
            this.work.close(route, new HttpError('invalid_input', 'Route is no longer available')),
          ),
        );
      };
    });
  }

  services() {
    if (this.admission.signal.aborted) return [];
    const services = new Set<NonNullable<Registration['service']>>();
    for (const route of this.routes.values()) {
      if (route.service && active(route)) services.add(route.service);
    }
    return [...services].sort((a, b) => a.name.localeCompare(b.name));
  }

  seal() {
    this.admission.abort(new HttpError('unavailable', 'Application is closing'));
  }

  dispatch(req: IncomingMessage, res: ServerResponse, url: URL) {
    this.admission.signal.throwIfAborted();
    const method = req.method;
    const path = url.pathname;
    const entries = [...this.routes.entries()].filter(
      ([key, route]) => key.startsWith(method + ' ') && active(route),
    );
    const matching = entries
      .sort(([, a], [, b]) => Number(a.parameterized) - Number(b.parameterized))
      .map(([, route]) => ({ route, match: route.pattern.exec(path) }))
      .find(({ match }) => match !== null);
    if (!matching?.match) return;
    const { route, match } = matching;
    const provider = req.headers['x-mini-harness-provider'];
    if (provider !== undefined && provider !== route.service?.provider)
      throw new HttpError('unavailable', 'Remote service provider has changed');
    let params: Record<string, string>;
    try {
      params = Object.fromEntries(
        Object.entries(match.groups ?? {}).map(([name, value]) => [name, decodeURIComponent(value)]),
      );
    } catch {
      throw new HttpError('invalid_input', 'Invalid URL encoding');
    }
    const disconnect = new AbortController();
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      disconnect.signal,
      this.admission.signal,
      ...(route.service ? [route.lifetime] : []),
    ]);
    const close = () => {
      if (res.headersSent) res.end();
    };
    signal.addEventListener('abort', close, { once: true });
    res.once('close', () => {
      signal.removeEventListener('abort', close);
      disconnect.abort();
    });
    return this.work.run(route, controller, async () => {
      signal.throwIfAborted();
      if (!active(route)) throw new HttpError('unavailable', 'Route is no longer available');
      const result = await route.handler({
        url,
        params,
        request: req,
        response: res,
        signal,
        async body(max) {
          const result = await requestBody(req, signal, max);
          signal.throwIfAborted();
          return result;
        },
      });
      if (res.destroyed || res.writableEnded || res.headersSent) return;
      signal.throwIfAborted();
      if (result instanceof HttpReply) {
        res.writeHead(result.status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          ...result.headers,
        });
        res.end(JSON.stringify(result.body));
      } else json(res, 200, result ?? null);
    });
  }
}
