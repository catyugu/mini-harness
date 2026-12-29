import { readdirSync, statSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';

export function holdUpload(url: string, headers: Record<string, string>, firstChunk: Buffer) {
  const request = httpRequest(url, { method: 'PUT', headers });
  // A deliberate disconnect resolves on close, even if the socket also reports an error.
  const closed = new Promise<void>((resolve) => request.once('close', resolve));
  request.on('error', () => {});
  request.on('response', (response) => response.resume());
  request.write(firstChunk);
  return { request, closed };
}

export function transferSizes(home: string) {
  const sizes: number[] = [];
  const entries = readdirSync(join(home, 'attachments', 'v1', 'tmp'), { withFileTypes: true });
  for (const { name, parentPath } of entries) {
    const stat = statSync(join(parentPath, name), { throwIfNoEntry: false });
    if (stat?.isFile()) sizes.push(stat.size);
  }
  return sizes;
}
