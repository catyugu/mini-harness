import type { SessionEntry } from '@mini-harness/session-log';
import { inputPresentation } from '@mini-harness/conversation-inbox';
import { defineProjection } from '@mini-harness/session-projection';
import { storedFiles } from './shared.ts';

export function originals(entry: SessionEntry | undefined) {
  const original = inputPresentation(entry);
  return original ? storedFiles(original) : [];
}

// All committed input records authorize retrieval, including off-branch and queued inputs.
export const attachmentReferences = defineProjection({
  source: 'log',
  initial: () => new Set<string>(),
  apply(ids, entry) {
    for (const { id } of originals(entry)) ids.add(id);
  },
  view: (ids): ReadonlySet<string> => ids,
});
