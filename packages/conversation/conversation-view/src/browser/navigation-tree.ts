import { useState } from 'react';
import type { SessionSummary } from '@mini-harness/conversation-stream';
import type { WorkspaceRecord } from '@mini-harness/workspaces';

type NavigationList = 'collapsed-workspaces' | `workspace:${string}` | `parent:${string}` | 'unbound';

export function orderList(workspace?: string | null, parent?: string | null): NavigationList {
  if (parent) return `parent:${parent}`;
  return workspace ? `workspace:${workspace}` : 'unbound';
}

function readList(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(value) && value.every((id) => typeof id === 'string')) return value;
  } catch {
    /* Storage can be unavailable. */
  }
  return [];
}

function writeList(key: string, ids: string[]) {
  try {
    if (ids.length) localStorage.setItem(key, JSON.stringify(ids));
    else localStorage.removeItem(key);
  } catch {
    /* The mounted navigation still owns its in-memory preference. */
  }
}

export function useNavigationList(list: NavigationList) {
  const key = 'mini-harness-' + list;
  const [ids, setIds] = useState(() => readList(key));
  return [
    ids,
    (next: string[]) => {
      setIds(next);
      writeList(key, next);
    },
  ] as const;
}

// Both stores have fetched their complete catalogs before the navigation is mounted.
export function pruneNavigation(workspaces: readonly WorkspaceRecord[], sessions: readonly SessionSummary[]) {
  const workspaceIds = new Set(workspaces.map((w) => w.id));
  const byId = new Map(sessions.map((s) => [s.id, s]));
  try {
    for (const key of Object.keys(localStorage)) {
      const match = /^mini-harness-(collapsed-workspaces|unbound|(?:parent|workspace):.+)$/.exec(key);
      if (!match) continue;
      const ids = readList(key);
      const kept = ids.filter((id) => {
        if (match[1] === 'collapsed-workspaces') return workspaceIds.has(id);
        const row = byId.get(id);
        return (
          row &&
          orderList(
            row.workspaceId,
            row.ownerId && byId.get(row.ownerId)?.workspaceId === row.workspaceId ? row.ownerId : null,
          ) === match[1]
        );
      });
      if (!ids.length || kept.length !== ids.length) writeList(key, kept);
    }
  } catch {
    /* Other preferences are never touched. */
  }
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
  const eligible = new Set<string>();
  const included = new Set<string>();
  for (const item of sessions) {
    const target = grouped.get(item.workspaceId);
    if (!target || (!target.showAll && !matches.has(item.id) && !item.title.toLowerCase().includes(query)))
      continue;
    eligible.add(item.id);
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
  return { grouped, eligible };
}
