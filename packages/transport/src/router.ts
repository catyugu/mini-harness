import { Service } from '@catyugu/mini-harness/cordis';
import { METHODS, type IncomingMessage, type ServerResponse } from 'node:http';
import { RequestWork } from './request-work.ts';
import { HttpError, HttpReply, type EndpointHandler, type RouteHandler, type RoutePort } from './index.ts';
import { eventStream, json } from './http.ts';
import { Check, queryInput, type Endpoint } from './shared/endpoint.ts';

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

export class RouteRegistry implements RoutePort {
  private readonly admission = new AbortController();
  private readonly routes = new Map<
    string,
    {
      pattern: RegExp;
      parameterized: boolean;
      handler: RouteHandler;
      lifetime: AbortSignal;
    }
  >();

  constructor(private readonly work: RequestWork) {}

  register<E extends Endpoint>(contract: E, handler: EndpointHandler<E>) {
    return this.raw(contract.method, contract.path, async (request) => {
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
    });
  }

  raw<Path extends string>(method: string, path: Path, handler: RouteHandler<Path>) {
    const caller = Service.caller(this);
    return caller.effect(() => {
      this.admission.signal.throwIfAborted();
      if (!METHODS.includes(method) || !/^\/[a-zA-Z0-9_:/-]+$/.test(path))
        throw new Error('Invalid route: ' + method + ' ' + path);
      const key = method + ' ' + path;
      if (this.routes.has(key)) throw new Error('Duplicate route: ' + key);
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
      const entry = {
        pattern: new RegExp('^/' + parts.join('/') + '$'),
        parameterized: path.includes(':'),
        // The compiled pattern guarantees the named parameters of this route.
        handler: handler as RouteHandler,
        lifetime: caller.fiber.signal,
      };
      this.routes.set(key, entry);
      return () => {
        this.routes.delete(key);
        return this.work.close(entry, new HttpError('invalid_input', 'Route is no longer available'));
      };
    });
  }

  has(method: string, path: string) {
    const route = this.routes.get(method + ' ' + path);
    return route !== undefined && !route.lifetime.aborted && !this.admission.signal.aborted;
  }

  available() {
    if (this.admission.signal.aborted) return [];
    return [...this.routes]
      .filter(([, route]) => !route.lifetime.aborted)
      .map(([key]) => key)
      .sort();
  }

  seal() {
    this.admission.abort(new HttpError('unavailable', 'Application is closing'));
  }

  dispatch(req: IncomingMessage, res: ServerResponse, url: URL) {
    this.admission.signal.throwIfAborted();
    const method = req.method;
    const path = url.pathname;
    const entries = [...this.routes.entries()].filter(
      ([key, route]) => key.startsWith(method + ' ') && !route.lifetime.aborted,
    );
    const matching = entries
      .sort(([, a], [, b]) => Number(a.parameterized) - Number(b.parameterized))
      .map(([, route]) => ({ route, match: route.pattern.exec(path) }))
      .find(({ match }) => match !== null);
    if (!matching?.match) return;
    const { route, match } = matching;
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
    const signal = AbortSignal.any([controller.signal, disconnect.signal, this.admission.signal]);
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
      if (route.lifetime.aborted) throw new HttpError('unavailable', 'Route is no longer available');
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
