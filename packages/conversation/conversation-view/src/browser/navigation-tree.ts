import { useState } from 'react';
import type { SessionSummary } from '@mini-harness/conversation-stream';
import type { WorkspaceRecord } from '@mini-harness/workspaces';

type NavigationList = 'collapsed-workspaces' | `workspace:${string}` | `parent:${string}` | 'unbound';

export function useNavigationList(list: NavigationList) {
  const key = 'mini-harness-' + list;
  const [ids, setIds] = useState<string[]>(() => JSON.parse(localStorage.getItem(key) ?? '[]'));
  return [
    ids,
    (next: string[]) => {
      if (next.length) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      setIds(next);
    },
  ] as const;
}

export function sessionHierarchy(
  workspaces: readonly WorkspaceRecord[],
  sessions: readonly SessionSummary[],
  find: (id: string) => SessionSummary | undefined,
  query: string,
  matches: ReadonlyMap<string, unknown>,
) {
  const group = (showAll: boolean) => ({ showAll, children: new Map<string | null, SessionSummary[]>() });
  const grouped = new Map<string | null, ReturnType<typeof group>>([[null, group(!query)]]);
  for (const { id, name, path } of workspaces)
    grouped.set(
      id,
      group(!query || name.toLowerCase().includes(query) || path.toLowerCase().includes(query)),
    );
  const owner = (item: SessionSummary) => {
    const parent = item.ownerId ? find(item.ownerId) : undefined;
    return parent?.workspaceId === item.workspaceId ? parent : undefined;
  };
  const included = new Set<string>();
  if (query)
    for (const item of sessions) {
      const target = grouped.get(item.workspaceId);
      if (!target || target.showAll || (!matches.has(item.id) && !item.title.toLowerCase().includes(query)))
        continue;
      for (let row: SessionSummary | undefined = item; row && !included.has(row.id); row = owner(row))
        included.add(row.id);
    }
  for (const item of sessions) {
    const target = grouped.get(item.workspaceId);
    if (!target || (!target.showAll && !included.has(item.id))) continue;
    const parent = owner(item)?.id ?? null;
    const siblings = target.children.get(parent);
    if (siblings) siblings.push(item);
    else target.children.set(parent, [item]);
  }
  return grouped;
}
