import { inputPresentation } from '@mini-harness/conversation';
import { defineProjection } from '@mini-harness/sessions/projection';
import { storedFiles } from './shared.ts';

// All committed input records authorize retrieval, including off-branch and queued inputs.
export const attachmentReferences = defineProjection({
  source: 'log',
  initial: () => new Set<string>(),
  apply(ids, entry) {
    const original = inputPresentation(entry);
    if (original) for (const file of storedFiles(original)) ids.add(file.id);
  },
  view: (ids): ReadonlySet<string> => ids,
});
