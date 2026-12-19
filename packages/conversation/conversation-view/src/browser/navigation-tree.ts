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

export function groupSessions(workspaces: readonly WorkspaceRecord[], sessions: readonly SessionSummary[]) {
  const grouped = new Map<string | null, SessionSummary[]>();
  grouped.set(null, []);
  for (const { id } of workspaces) grouped.set(id, []);
  for (const session of sessions) grouped.get(session.workspaceId)?.push(session);
  return grouped;
}

export function sessionHierarchy(
  sessions: readonly SessionSummary[],
  find: (id: string) => SessionSummary | undefined,
  query: string,
  matches?: { has(id: string): boolean },
) {
  const owner = (item: SessionSummary) => {
    const parent = item.ownerId ? find(item.ownerId) : undefined;
    return parent?.workspaceId === item.workspaceId ? parent : undefined;
  };
  let visible = sessions;
  if (query) {
    const included = new Set<string>();
    for (const item of sessions)
      if (item.title.toLowerCase().includes(query) || matches?.has(item.id))
        for (let row: SessionSummary | undefined = item; row && !included.has(row.id); row = owner(row))
          included.add(row.id);
    visible = sessions.filter(({ id }) => included.has(id));
  }
  const children = new Map<string | null, SessionSummary[]>();
  for (const item of visible) {
    const parent = owner(item)?.id ?? null;
    const group = children.get(parent) ?? [];
    group.push(item);
    children.set(parent, group);
  }

  return { children, visible };
}
