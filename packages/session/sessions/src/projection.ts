import { DomainError } from '@mini-harness/platform/errors';
import { pluginIdPattern, isScopeAddress } from '@mini-harness/cordis-include/profile';
import type { RecordPresentation, SessionDisplayRecord } from './shared/display-record.ts';
import type { SessionEntry } from './log-api.ts';

/** Select content explicitly from the event, without interpreting its business meaning. */
export function displayContent(event: object, display: RecordPresentation): unknown {
  if (!display.source) return display.content;
  let value: unknown = event;
  for (const key of display.source) {
    if (
      (typeof key !== 'string' && (typeof key !== 'number' || !Number.isSafeInteger(key) || key < 0)) ||
      !value ||
      typeof value !== 'object' ||
      !Object.hasOwn(value, key)
    )
      throw new Error('Invalid record display source');
    value = (value as Record<string | number, unknown>)[key];
  }
  return value;
}

export function validateRecordPresentation(event: object, display: RecordPresentation) {
  if (!display || typeof display !== 'object') throw new Error('Invalid record presentation');
  const { owner } = display;
  if (
    !owner ||
    typeof owner.pluginId !== 'string' ||
    !pluginIdPattern.test(owner.pluginId) ||
    typeof owner.instanceId !== 'string' ||
    !ownsRecord(owner.pluginId, owner.instanceId) ||
    (display.id !== undefined && (typeof display.id !== 'string' || !display.id.trim())) ||
    typeof display.kind !== 'string' ||
    !display.kind.trim() ||
    typeof display.title !== 'string' ||
    !display.title.trim() ||
    display.title.length > 140 ||
    (display.source !== undefined &&
      (!Array.isArray(display.source) || !display.source.length || Object.hasOwn(display, 'content')))
  )
    throw new Error('Invalid record presentation');
  displayContent(event, display);
}

function ownsRecord(pluginId: string, instanceId: string) {
  if (instanceId === pluginId) return true;
  const slash = instanceId.indexOf('/');
  return slash > 0 && isScopeAddress(instanceId.slice(0, slash)) && instanceId.slice(slash + 1) === pluginId;
}

export function displayRecords(entry: SessionEntry): SessionDisplayRecord[] {
  return (entry.displays ?? []).map((display, index, all) => ({
    type: 'record',
    id: display.id ?? (all.length === 1 ? entry.id : entry.id + ':' + index),
    plugin: display.owner.pluginId,
    instanceId: display.owner.instanceId,
    kind: display.kind,
    title: display.title,
    content: displayContent(entry, display),
  }));
}

/** The log supplies traversal and caching; each domain owns its deterministic reducer. */
export interface ProjectionDefinition<State, View, Source = import('./log-api.ts').SessionLogReader> {
  source: 'log' | 'branch' | 'branch-log';
  initial(): State;
  apply(state: State, entry: SessionEntry, log: Source): void;
  view(state: State, log: Source, leafId: string | null, ancestry: ReadonlySet<string | null>): View;
}

export function defineProjection<
  State,
  View,
  Source extends object = import('./log-api.ts').SessionLogReader,
>(definition: ProjectionDefinition<State, View, Source>) {
  type Reader = Source & import('./log-api.ts').SessionLogReader;
  const states = new WeakMap<
    Source,
    {
      sequence: number;
      leafId: string | null;
      state: State;
      view: View;
      ancestry: Set<string | null>;
    }
  >();
  const read = (log: Reader, leafId = log.leafId): View => {
    let cached = states.get(log);
    let ancestry = cached?.ancestry ?? new Set<string | null>([null]);
    let entries: SessionEntry[];
    if (definition.source === 'log') entries = log.entries(cached?.sequence ?? 0);
    else {
      const branch: SessionEntry[] = [];
      let ancestor = leafId;
      while (ancestor !== null && ancestor !== cached?.leafId) {
        const entry = log.entry(ancestor);
        if (!entry || entry.type !== 'plugin-record' || entry.category !== undefined)
          throw new DomainError('invalid_input', 'Unknown session branch');
        branch.push(entry);
        ancestor = entry.parentId;
      }
      const sequence = cached?.sequence ?? 0;
      if (cached && (ancestor !== cached.leafId || branch.some((entry) => entry.seq <= sequence))) {
        cached = undefined;
        states.delete(log);
        ancestry = new Set([null]);
        branch.length = 0;
        for (ancestor = leafId; ancestor !== null; ) {
          const entry = log.entry(ancestor);
          if (!entry || entry.type !== 'plugin-record' || entry.category !== undefined)
            throw new DomainError('invalid_input', 'Unknown session branch');
          branch.push(entry);
          ancestor = entry.parentId;
        }
      }
      for (const entry of branch) ancestry.add(entry.id);
      entries = definition.source === 'branch' ? branch.reverse() : log.entries(cached?.sequence ?? 0);
    }
    if (!cached || entries.length || cached.leafId !== leafId) {
      let selected = entries;
      if (definition.source === 'branch-log')
        selected = entries.filter(
          (entry) =>
            entry.type !== 'branch-selection' && ancestry.has(entry.category ? entry.parentId : entry.id),
        );
      cached = reduce(log, leafId, selected, entries.at(-1)?.seq ?? cached?.sequence ?? 0, ancestry);
    }
    return cached.view;
  };

  function reduce(
    source: Source,
    leafId: string | null,
    entries: readonly SessionEntry[],
    sequence: number,
    ancestry = new Set<string | null>([null]),
  ) {
    try {
      const state = states.get(source)?.state ?? definition.initial();
      for (const entry of entries) definition.apply(state, entry, source);
      const cached = {
        sequence,
        leafId,
        state,
        view: definition.view(state, source, leafId, ancestry),
        ancestry,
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
    source: Source & {
      readonly sequence: number;
      readonly leafId: string | null;
      ancestors(): Iterable<string>;
    },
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
    const ancestry =
      cached?.leafId === source.leafId ? cached.ancestry : new Set([null, ...source.ancestors()]);
    return reduce(source, source.leafId, appended, source.sequence, ancestry).view;
  };
  return read;
}

/** The same selected-path membership is shared by transactional precondition checks. */
const branchEntries = defineProjection({
  source: 'branch',
  initial: () => new Map<string, SessionEntry>(),
  apply: (entries, entry) => {
    entries.set(entry.id, entry);
  },
  view: (entries): ReadonlyMap<string, SessionEntry> => entries,
});

/** Find a record on the selected path without exposing the shared index. */
export function branchEntry(log: import('./log-api.ts').SessionLogReader, id: string, leafId = log.leafId) {
  return branchEntries(log, leafId).get(id);
}
