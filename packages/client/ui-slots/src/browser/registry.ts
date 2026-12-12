import type { ComponentType } from 'react';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import type {
  SlotChildren,
  SlotKind,
  CompositionName,
  SlotOutlet,
  SlotView,
  SlotViewProps,
} from './api.ts';

type View = ComponentType<SlotViewProps>;
type SlotKey = string | View;
type Entry = {
  View: View;
  cell: SlotKey;
  priority: number;
  order: number;
  children: SlotChildren;
  metadata?: unknown;
};
type Selected = SlotView<SlotViewProps, unknown>;
type RegistrationOptions = {
  key?: string;
  priority?: number;
  order?: number;
  children?: SlotChildren;
  metadata?: unknown;
};

/** One ledger; single slots have one cell, list and keyed slots have one cell per key. */
function select(entries: readonly Entry[], kind: SlotKind | undefined) {
  const cells = new Map<SlotKey, number>();
  const winners: Entry[] = [];
  for (const entry of [...entries].sort((a, b) => a.priority - b.priority)) {
    if (kind === 'keyed' && typeof entry.cell !== 'string') throw new Error('Missing keyed contribution key');
    const cell = kind === 'single' || kind === 'factory' ? '' : entry.cell;
    const previous = cells.get(cell);
    if (previous === entry.priority) throw new Error('Conflicting contribution priority: ' + String(cell));
    if (previous === undefined) winners.push(entry);
    cells.set(cell, entry.priority);
  }
  return winners.sort((a, b) => a.order - b.order);
}

class SlotRecord implements SlotOutlet<SlotViewProps, unknown> {
  declaration?: { kind: SlotKind };
  entries: readonly Entry[] = [];
  private snapshot: readonly Selected[] = [];
  private readonly active = new Map<Entry, { view: Selected; lifetime: AbortController }>();
  private readonly notify: () => void;
  readonly subscribe: ReturnType<typeof createNotifier>['subscribe'];

  constructor(
    readonly name: CompositionName,
    signal: AbortSignal,
    report: (error: unknown) => void,
    private readonly nextId: () => number,
  ) {
    const { subscribe, notify } = createNotifier(signal, report);
    this.subscribe = subscribe;
    this.notify = notify;
  }

  get kind() {
    return this.declaration?.kind;
  }

  getSnapshot = () => this.snapshot;

  update(entries: readonly Entry[]) {
    for (const [entry, instance] of this.active) {
      if (entries.includes(entry)) continue;
      instance.lifetime.abort();
      this.active.delete(entry);
    }
    const next = entries.map((entry) => {
      const previous = this.active.get(entry);
      if (previous) return previous.view;
      const lifetime = new AbortController();
      const { View, cell, children, metadata } = entry;
      const view = {
        id: this.nextId(),
        key: typeof cell === 'string' ? cell : '',
        View,
        signal: lifetime.signal,
        children,
        ...(metadata === undefined ? {} : { metadata }),
      };
      this.active.set(entry, { view, lifetime });
      return view;
    });
    if (next.length === this.snapshot.length && next.every((view, index) => view === this.snapshot[index]))
      return;
    this.snapshot = next;
    this.notify();
  }

  replace(entries: readonly Entry[]) {
    const selected = select(entries, this.kind);
    this.entries = entries;
    if (this.declaration) this.update(selected);
  }
}

/** Stable per-name sources outlive declarations; only selected view lifetimes are revoked. */
export class SlotCore {
  private readonly records = new Map<CompositionName, SlotRecord>();
  private nextId = 0;

  constructor(
    private readonly signal: AbortSignal,
    private readonly report: (error: unknown) => void,
  ) {}

  private record(name: CompositionName) {
    let record = this.records.get(name);
    if (!record) {
      record = new SlotRecord(name, this.signal, this.report, () => this.nextId++);
      this.records.set(name, record);
    }
    return record;
  }

  declare(name: CompositionName, kind: SlotKind) {
    const record = this.record(name);
    if (record.declaration) throw new Error('Duplicate slot owner: ' + name);
    const selected = select(record.entries, kind);
    const declaration = { kind };
    record.declaration = declaration;
    record.update(selected);
    return () => {
      if (record.declaration !== declaration) return;
      delete record.declaration;
      record.update([]);
    };
  }

  outlet<P extends SlotViewProps, M>(name: CompositionName): SlotOutlet<P, M> {
    return this.record(name) as SlotOutlet<P, M>;
  }

  register<P extends SlotViewProps>(
    name: CompositionName,
    View: ComponentType<P>,
    option?: RegistrationOptions,
  ) {
    if (typeof View !== 'function' && (!View || typeof View !== 'object' || !('$$typeof' in View)))
      throw new Error('Invalid slot component: ' + name);
    const record = this.record(name);
    const entry: Entry = {
      View: View as View,
      cell: option?.key ?? (View as View),
      priority: option?.priority ?? 0,
      order: option?.order ?? 0,
      children: option?.children ?? [],
      ...(option?.metadata === undefined ? {} : { metadata: option.metadata }),
    };
    record.replace([...record.entries, entry]);
    return () => {
      if (record.entries.includes(entry)) record.replace(record.entries.filter((item) => item !== entry));
    };
  }
}
