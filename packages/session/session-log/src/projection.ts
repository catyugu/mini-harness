import { DomainError } from '@mini-harness/operation-error';
import type { SessionEntry, SessionHistoryPosition, SessionLogReader } from './index.ts';

/** The log supplies traversal and caching; each domain owns its deterministic reducer. */
export interface ProjectionDefinition<State, View, Source = SessionLogReader> {
  source: 'log' | 'branch' | 'branch-log';
  initial(): State;
  apply(state: State, entry: SessionEntry, log: Source): void;
  view(
    state: State,
    log: Source,
    leafId: string | null,
    entries: readonly SessionEntry[],
    previous?: NoInfer<View>,
  ): View;
}

export function defineProjection<State, View, Source extends object = SessionLogReader>(
  definition: ProjectionDefinition<State, View, Source>,
) {
  type Fold = { sequence: number; leafId: string | null; state: State; view: View };
  const states = new WeakMap<Source, Fold>();

  function reduce(
    log: Source,
    leafId: string | null,
    entries: readonly SessionEntry[],
    sequence: number,
    cached?: Fold,
    previous?: View,
  ): View {
    try {
      const state = cached?.state ?? definition.initial();
      for (const entry of entries) definition.apply(state, entry, log);
      const view = definition.view(state, log, leafId, entries, previous);
      states.set(log, { sequence, leafId, state, view });
      return view;
    } catch (error) {
      // Do not reuse a fold that failed after mutating its state.
      states.delete(log);
      throw error;
    }
  }

  const continues = (position: SessionHistoryPosition, cached: Fold, leafId = position.leafId) =>
    cached.leafId === leafId || position.branchAnchor(cached.sequence, leafId) === cached.leafId;
  const read = (log: Source & SessionLogReader, leafId = log.leafId): View => {
    let cached = states.get(log);
    const { source } = definition;
    if (source !== 'log') {
      assertLeaf(log, leafId);
      if (cached && !continues(log.position, cached, leafId)) cached = undefined;
    }
    const sequence = cached?.sequence ?? 0;
    const entries =
      source === 'branch' ? branchSuffix(log, leafId, cached?.leafId ?? null) : log.entries(sequence);
    if (!entries.length && cached?.leafId === leafId) return cached.view;
    const member = source === 'branch-log' && log.position.branchMembership(leafId);
    const selected = member
      ? entries.filter(
          (entry) => entry.type !== 'branch-selection' && member(entry.category ? entry.parentId : entry.id),
        )
      : entries;
    return reduce(log, leafId, selected, entries.at(-1)?.seq ?? sequence, cached);
  };

  /** Adapt Sessions' native namespace index without loading unrelated transcript payloads. */
  read.indexed = (
    log: Source & SessionHistoryPosition,
    entries: (after: number) => readonly SessionEntry[],
  ): View => {
    if (definition.source !== 'log') throw new Error('Indexed projections require physical-log order');
    const { sequence, leafId } = log;
    const cached = states.get(log);
    if (cached?.sequence === sequence && cached.leafId === leafId) return cached.view;
    const appended = entries(cached?.sequence ?? 0);
    if (cached?.leafId === leafId && !appended.length) {
      cached.sequence = sequence;
      return cached.view;
    }
    return reduce(
      log,
      leafId,
      appended,
      sequence,
      cached,
      cached && continues(log, cached) ? cached.view : undefined,
    );
  };
  return read;
}

function assertLeaf(log: SessionLogReader, leafId: string | null) {
  if (leafId === null || leafId === log.leafId) return;
  const leaf = log.entry(leafId);
  if (!leaf || leaf.type !== 'plugin-record' || leaf.category !== undefined)
    throw new DomainError('invalid_input', 'Unknown session branch');
}

function branchSuffix(log: SessionLogReader, leafId: string | null, after: string | null) {
  const entries: SessionEntry[] = [];
  while (leafId !== null && leafId !== after) {
    const entry = log.entry(leafId);
    if (!entry || entry.type !== 'plugin-record' || entry.category !== undefined)
      throw new DomainError('invalid_input', 'Unknown session branch');
    entries.push(entry);
    leafId = entry.parentId;
  }
  return entries.reverse();
}

/** Find an entry on a branch via native topology, not a separate record index. */
export function branchEntry(log: SessionLogReader, id: string, leafId = log.leafId) {
  assertLeaf(log, leafId);
  if (log.position.branchMembership(leafId)(id)) return log.entry(id);
}
