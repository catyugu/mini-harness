import type { OfflineSessionHistory } from '@mini-harness/sessions/authority';
import { inspectHomeHistory } from '@mini-harness/sessions/authority';
import { originalIds } from './references.ts';
import { collectOriginals } from './storage.ts';

export function collectAttachments(
  home: string,
  authorities: readonly OfflineSessionHistory[],
  apply: boolean,
) {
  return inspectHomeHistory(home, authorities, (histories) => {
    const retained = new Set<string>();
    for (const history of histories)
      for (const entry of history) for (const id of originalIds(entry)) retained.add(id);
    return collectOriginals(home, retained, apply);
  });
}
