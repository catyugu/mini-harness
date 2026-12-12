import type { IncomingMessage, ServerResponse } from 'node:http';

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
