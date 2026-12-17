import { createHash } from 'node:crypto';
import type { SessionEntry } from '@mini-harness/session-log';
import type { SessionRecord } from '@mini-harness/session-data';

export const sessionLogVersion = 4;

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
