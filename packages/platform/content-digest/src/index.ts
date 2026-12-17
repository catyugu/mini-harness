import { createHash } from 'node:crypto';

export const sha256Pattern = /^[a-f0-9]{64}$/;
export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
