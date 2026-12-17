import type { ServerResponse } from 'node:http';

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
