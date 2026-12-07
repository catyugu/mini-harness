import { createHash } from 'node:crypto';
import type { SessionEntry } from './log-api.ts';
import type { SessionRecord } from './shared/identity.ts';

export const sessionLogVersion = 2;

export function logHeader({ id, createdAt }: Pick<SessionRecord, 'id' | 'createdAt'>) {
  return { type: 'session', version: sessionLogVersion, id, createdAt } as const;
}

export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function checkedEntry(entry: SessionEntry) {
  return { ...entry, checksum: digest(entry) };
}

export function exportHistory(record: SessionRecord, entries: readonly SessionEntry[]) {
  return [
    JSON.stringify(logHeader(record)),
    ...entries.map((entry) => JSON.stringify(checkedEntry(entry))),
    '',
  ].join('\n');
}
