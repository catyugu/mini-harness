import { logHeader, checkedEntry } from './jsonl.ts';
import type { SessionEntry } from './log-api.ts';
import type { SessionRecord } from './shared/identity.ts';

export function exportHistory(record: SessionRecord, entries: readonly SessionEntry[]) {
  return [
    JSON.stringify(logHeader(record)),
    ...entries.map((entry) => JSON.stringify(checkedEntry(entry))),
    '',
  ].join('\n');
}
