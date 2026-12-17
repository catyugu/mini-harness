import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readLocalSecret, writeLocalSecret } from '@mini-harness/platform/local-secret';
import { tryLease, withLease } from '@mini-harness/platform/lease';
import type { SessionEntry } from './log-api.ts';

/** A stable backing dataset and a complete view that excludes writers until inspect returns. */
export interface OfflineSessionHistory {
  readonly id: string;
  inspect<T>(inspect: (entries: Iterable<SessionEntry>) => T): T;
}

const file = (home: string) => join(home, 'session-authorities');
const lock = (home: string) => file(home) + '.lock';

function sources(home: string): (string | null)[] | undefined {
  const saved = readLocalSecret(file(home));
  if (saved === undefined) return;
  const ids: unknown = JSON.parse(saved);
  if (
    !Array.isArray(ids) ||
    ids.some((id) => id !== null && (typeof id !== 'string' || !id)) ||
    new Set(ids).size !== ids.length
  )
    throw new Error('Invalid Home history authorities');
  return ids;
}

/** Establish completeness only before any profile or data has been created. */
export function initializeHistoryAuthorities(home: string) {
  withLease(lock(home), () => {
    if (
      readdirSync(home).some(
        (name) => !['.admission.lock', 'instances', 'session-authorities.lock'].includes(name),
      ) ||
      readdirSync(join(home, 'instances')).length
    )
      throw new Error('Initialize attachment collection only on a fresh Home');
    writeLocalSecret(file(home), '[]');
  });
}

export function observeHistoryAuthority(home: string, source: () => OfflineSessionHistory | undefined) {
  if (!existsSync(file(home))) return;
  const authority = source();
  const id = authority?.id ?? null;
  withLease(lock(home), () => {
    const known = sources(home)!;
    if (!known.includes(id)) writeLocalSecret(file(home), JSON.stringify([...known, id]));
  });
  return authority;
}

export function inspectHomeHistory<T>(
  home: string,
  authorities: readonly OfflineSessionHistory[],
  inspect: (histories: readonly Iterable<SessionEntry>[]) => T,
): T {
  using lease = tryLease(lock(home));
  if (!lease) throw new Error('Home history authority is active');
  const known = sources(home);
  if (!known?.length) throw new Error('Cannot prove complete Home history authority');
  const supplied = new Set(authorities.map(({ id }) => id));
  if (known.length !== authorities.length || known.some((id) => id === null || !supplied.has(id)))
    throw new Error('Missing or mismatched Home history authority');
  const visit = (histories: readonly Iterable<SessionEntry>[]): T => {
    const next = authorities[histories.length];
    return next ? next.inspect((entries) => visit([...histories, entries])) : inspect(histories);
  };
  return visit([]);
}
