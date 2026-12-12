import type { ComponentType } from 'react';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import type {
  SlotDeclarations,
  SlotKind,
  SlotName,
  CompositionName,
  SlotOutlet,
  SlotView,
  SlotViewProps,
} from './api.ts';

type View = ComponentType<SlotViewProps>;
type Entry = {
  View: View;
  key?: string;
  id?: string;
  registrant?: string;
  label?: LocalizedText;
  priority: number;
  order: number;
  children: SlotDeclarations;
  metadata?: unknown;
  select?: (owner: object) => unknown;
};
type Selected = SlotView<SlotViewProps, unknown>;
type RegistrationOptions = {
  key?: string;
  id?: string;
  label?: LocalizedText;
  priority?: number;
  order?: number;
  children?: SlotDeclarations;
  metadata?: unknown;
  select?: (owner: never) => unknown;
};

/** One ledger; chain entries elect in priority order, other kinds shadow within cells. */
function select(entries: readonly Entry[], kind: SlotKind | undefined) {
  const ordered = [...entries].sort((a, b) => a.priority - b.priority);
  if (kind === 'chain') {
    for (const entry of ordered)
      if (!entry.select) throw new Error('Missing chain selector');
    return ordered;
  }
  const cells = new Map<string | undefined, number>();
  const winners: Entry[] = [];
  for (const entry of ordered) {
    let cell: string | undefined;
    switch (kind) {
      case 'keyed':
        if (typeof entry.key !== 'string') throw new Error('Missing keyed contribution key');
        cell = entry.key;
        break;
      case 'list':
        if (typeof entry.id !== 'string') throw new Error('Missing list contribution id');
        cell = entry.id;
        break;
      case 'hoc':
        if (typeof entry.id !== 'string') throw new Error('Missing HOC contribution id');
        cell = JSON.stringify([entry.key ?? null, entry.id]);
        break;
      case undefined:
        continue;
    }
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
      const { View, key, id, children, metadata, registrant, label, select } = entry;
      const view = {
        id: this.nextId(),
        key: (this.kind === 'list' || this.kind === 'hoc' ? id : key) ?? '',
        View,
        signal: lifetime.signal,
        children,
        ...(metadata === undefined ? {} : { metadata }),
        ...(registrant === undefined ? {} : { registrant }),
        ...(label === undefined ? {} : { label }),
        ...(this.kind === 'hoc' && key !== undefined ? { dispatchKey: key } : {}),
        ...(select === undefined ? {} : { select }),
      };
      this.active.set(entry, { view, lifetime });
      return view;
    });
    if (next.length === this.snapshot.length && next.every((view, index) => view === this.snapshot[index]))
      return;
    this.snapshot = next;
    this.notify();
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
    registrant?: string,
  ) {
    if (typeof View !== 'function' && (!View || typeof View !== 'object' || !('$$typeof' in View)))
      throw new Error('Invalid slot component: ' + name);
    const record = this.record(name);
    const children = Object.entries(option?.children ?? {}) as [SlotName, { kind: SlotKind }][];
    const declarations = children.map(([child, declaration]) => {
      const outlet = this.record(child);
      if (outlet === record || outlet.declaration) throw new Error('Duplicate slot owner: ' + child);
      select(outlet.entries, declaration.kind);
      return { outlet, declaration };
    });
    const entry: Entry = {
      View: View as View,
      ...(option?.key === undefined ? {} : { key: option.key }),
      ...(option?.id === undefined ? {} : { id: option.id }),
      ...(registrant === undefined ? {} : { registrant }),
      priority: option?.priority ?? 0,
      order: option?.order ?? 0,
      children: option?.children ?? {},
      ...(option?.label === undefined ? {} : { label: option.label }),
      ...(option?.metadata === undefined ? {} : { metadata: option.metadata }),
      ...(option?.select === undefined ? {} : { select: option.select as (owner: object) => unknown }),
    };
    const next = [...record.entries, entry];
    const selected = select(next, record.kind);
    record.entries = next;
    for (const { outlet, declaration } of declarations) outlet.declaration = declaration;
    record.update(selected);
    for (const { outlet } of declarations) outlet.update(select(outlet.entries, outlet.kind));
    return () => {
      if (!record.entries.includes(entry)) return;
      record.entries = record.entries.filter((item) => item !== entry);
      for (const { outlet } of declarations) delete outlet.declaration;
      record.update(select(record.entries, record.kind));
      for (const { outlet } of declarations) outlet.update(select(outlet.entries, outlet.kind));
    };
  }
}
