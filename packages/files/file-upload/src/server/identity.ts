import { randomBytes } from 'node:crypto';
import { sha256 } from '@mini-harness/platform/content-address';
import { HttpError, type RouteRequest } from '@mini-harness/transport';
import type { UploadReceipt } from '../index.ts';

export function uploadClient({ request }: RouteRequest) {
  const key = request.headers['x-mini-harness-client-key'];
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key))
    throw new HttpError('forbidden', 'A private client key is required');
  return sha256(Buffer.from(JSON.stringify([request.headers.authorization, key])));
}

export function uploadReceipt(client: string): UploadReceipt {
  return { client, token: randomBytes(24).toString('hex') };
}
