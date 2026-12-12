import type { ComponentType } from 'react';
import type {
  SlotChildren,
  SlotKind,
  SlotMap,
  SlotMetadata,
  SlotName,
  SlotOptions,
  SlotOutlet,
  SlotOwnerProps,
  SlotView,
  SlotViewProps,
} from './api.ts';

type View = ComponentType<SlotViewProps>;
type SlotKey = string | View;
type Entry = {
  View: View;
  cell: SlotKey;
  key: string;
  priority: number;
  order: number;
  children: SlotChildren;
  metadata?: unknown;
};
type Selected = SlotView<SlotViewProps, unknown>;

interface Declaration {
  outlet: SlotOutlet<SlotViewProps, unknown>;
  update(entries: readonly Entry[]): void;
}

interface SlotRecord {
  entries: readonly Entry[];
  owner?: Declaration;
}

/** One ledger; single slots have one cell, list and keyed slots have one cell per key. */
function select(entries: readonly Entry[], kind: SlotKind | undefined) {
  const cells = new Map<SlotKey, number>();
  const winners: Entry[] = [];
  for (const entry of [...entries].sort((a, b) => a.priority - b.priority)) {
    if (kind === 'keyed' && typeof entry.cell !== 'string') throw new Error('Missing keyed contribution key');
    const cell = kind === 'single' ? '' : entry.cell;
    const previous = cells.get(cell);
    if (previous === entry.priority) throw new Error('Conflicting contribution priority: ' + String(cell));
    if (previous === undefined) winners.push(entry);
    cells.set(cell, entry.priority);
  }
  return winners.sort((a, b) => a.order - b.order);
}

/** Registry core: no renderer or Cordis runtime. Callers own the returned disposers. */
export class SlotCore {
  private readonly records = new Map<SlotName, SlotRecord>();
  private nextId = 0;

  declare<N extends SlotName>(
    name: N,
    kind: SlotMap[N]['kind'],
    report: (error: unknown) => void,
  ) {
    const record: SlotRecord = this.records.get(name) ?? { entries: [] };
    if (record.owner) throw new Error('Duplicate slot owner: ' + name);
    const selected = select(record.entries, kind);
    const active = new Map<Entry, { view: Selected; lifetime: AbortController }>();
    const listeners = new Set<() => void>();
    let snapshot: readonly Selected[] = [];
    const outlet = {
      name,
      kind,
      getSnapshot: () => snapshot,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const owner: Declaration = {
      outlet,
      update: (entries) => {
        for (const [entry, instance] of active) {
          if (entries.includes(entry)) continue;
          instance.lifetime.abort();
          active.delete(entry);
        }
        const next = entries.map((entry) => {
          const previous = active.get(entry);
          if (previous) return previous.view;
          const lifetime = new AbortController();
          const { View, key, children, metadata } = entry;
          const view = {
            id: this.nextId++,
            key,
            View,
            signal: lifetime.signal,
            children,
            ...(metadata === undefined ? {} : { metadata }),
          };
          active.set(entry, { view, lifetime });
          return view;
        });
        if (next.length === snapshot.length && next.every((view, index) => view === snapshot[index])) return;
        snapshot = next;
        for (const notify of listeners) {
          try {
            notify();
          } catch (error) {
            report(error);
          }
        }
      },
    };
    record.owner = owner;
    this.records.set(name, record);
    owner.update(selected);
    return {
      outlet: outlet as SlotOutlet<SlotViewProps & SlotOwnerProps<N>, SlotMetadata<N>>,
      dispose: () => {
        if (record.owner !== owner) return;
        delete record.owner;
        if (!record.entries.length) this.records.delete(name);
        owner.update([]);
      },
    };
  }

  outlet<N extends SlotName>(name: N): SlotOutlet<SlotViewProps & SlotOwnerProps<N>, SlotMetadata<N>> {
    const outlet = this.records.get(name)?.owner?.outlet;
    if (!outlet) throw new Error('Undeclared slot: ' + name);
    return outlet as SlotOutlet<SlotViewProps & SlotOwnerProps<N>, SlotMetadata<N>>;
  }

  register<N extends SlotName>(
    name: N,
    View: ComponentType<SlotViewProps & SlotOwnerProps<N>>,
    option?: SlotOptions<N>,
  ) {
    if (typeof View !== 'function' && (!View || typeof View !== 'object' || !('$$typeof' in View)))
      throw new Error('Invalid slot component: ' + name);
    const record: SlotRecord = this.records.get(name) ?? { entries: [] };
    const entry: Entry = {
      View: View as View,
      cell: option?.key ?? (View as View),
      key: option?.key ?? '',
      priority: option?.priority ?? 0,
      order: option?.order ?? 0,
      children: option?.children ?? [],
      ...(option?.metadata === undefined ? {} : { metadata: option.metadata }),
    };
    const publish = (entries: readonly Entry[]) => {
      const selected = select(entries, record.owner?.outlet.kind);
      record.entries = entries;
      record.owner?.update(selected);
    };
    publish([...record.entries, entry]);
    this.records.set(name, record);
    return () => {
      if (!record.entries.includes(entry)) return;
      publish(record.entries.filter((item) => item !== entry));
      if (!record.entries.length && !record.owner) this.records.delete(name);
    };
  }
}
