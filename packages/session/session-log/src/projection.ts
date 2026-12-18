import { DomainError } from '@mini-harness/operation-error';
import type { SessionEntry, SessionHistoryPosition, SessionLogReader } from './index.ts';

/** The log supplies traversal and caching; each domain owns its deterministic reducer. */
export interface ProjectionDefinition<State, View, Source = SessionLogReader> {
  source: 'log' | 'branch' | 'branch-log';
  initial(): State;
  apply(state: State, entry: SessionEntry, log: Source): void;
  view(state: State, log: Source, leafId: string | null): View;
}

export function defineProjection<State, View, Source extends object = SessionLogReader>(
  definition: ProjectionDefinition<State, View, Source>,
) {
  type Reader = Source & SessionLogReader;
  const states = new WeakMap<
    Source,
    {
      sequence: number;
      leafId: string | null;
      state: State;
      view: View;
    }
  >();
  const read = (log: Reader, leafId = log.leafId): View => {
    let cached = states.get(log);
    let entries: SessionEntry[];
    if (definition.source === 'log') entries = log.entries(cached?.sequence ?? 0);
    else {
      const branch: SessionEntry[] = [];
      let ancestor = leafId;
      let reusable = cached?.leafId;
      while (ancestor !== null && ancestor !== reusable) {
        const entry = log.entry(ancestor);
        if (!entry || entry.type !== 'plugin-record' || entry.category !== undefined)
          throw new DomainError('invalid_input', 'Unknown session branch');
        // An older suffix needs a full fold. Continue towards the root without retracing it.
        if (cached && entry.seq <= cached.sequence) reusable = undefined;
        branch.push(entry);
        ancestor = entry.parentId;
      }
      if (cached && ancestor !== reusable) {
        cached = undefined;
        states.delete(log);
      }
      entries = definition.source === 'branch' ? branch.reverse() : log.entries(cached?.sequence ?? 0);
    }
    if (!cached || entries.length || cached.leafId !== leafId) {
      let selected = entries;
      if (definition.source === 'branch-log') {
        const onBranch = log.position.branchMembership(leafId);
        selected = entries.filter(
          (entry) =>
            entry.type !== 'branch-selection' && onBranch(entry.category ? entry.parentId : entry.id),
        );
      }
      cached = reduce(log, leafId, selected, entries.at(-1)?.seq ?? cached?.sequence ?? 0);
    }
    return cached.view;
  };

  function reduce(source: Source, leafId: string | null, entries: readonly SessionEntry[], sequence: number) {
    try {
      const state = states.get(source)?.state ?? definition.initial();
      for (const entry of entries) definition.apply(state, entry, source);
      const cached = {
        sequence,
        leafId,
        state,
        view: definition.view(state, source, leafId),
      };
      states.set(source, cached);
      return cached;
    } catch (error) {
      // A failed fold may have mutated its state without advancing the cursor.
      states.delete(source);
      throw error;
    }
  }

  /** Adapt Sessions' native namespace index without loading unrelated transcript payloads. */
  read.indexed = (
    source: Source & SessionHistoryPosition,
    entries: (after: number) => readonly SessionEntry[],
  ): View => {
    if (definition.source !== 'log') throw new Error('Indexed projections require physical-log order');
    const cached = states.get(source);
    if (cached?.sequence === source.sequence && cached.leafId === source.leafId) return cached.view;
    const appended = entries(cached?.sequence ?? 0);
    if (cached && !appended.length && cached.leafId === source.leafId) {
      cached.sequence = source.sequence;
      return cached.view;
    }
    return reduce(source, source.leafId, appended, source.sequence).view;
  };
  return read;
}

/** Find an entry on a branch via native topology, not a separate record index. */
export function branchEntry(log: SessionLogReader, id: string, leafId = log.leafId) {
  if (leafId !== null && leafId !== log.leafId) {
    const leaf = log.entry(leafId);
    if (!leaf || leaf.type !== 'plugin-record' || leaf.category !== undefined)
      throw new DomainError('invalid_input', 'Unknown session branch');
  }
  if (log.position.branchMembership(leafId)(id)) return log.entry(id);
}
