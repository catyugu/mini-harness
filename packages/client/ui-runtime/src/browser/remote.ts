import type { Context } from '@catyugu/mini-harness/cordis';
import {
  endpointUrl,
  InvalidResponse,
  parseOutput,
  type Endpoint,
  type InputOf,
  type OutputOf,
} from '@mini-harness/transport/endpoint';
import { api } from './http.ts';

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
