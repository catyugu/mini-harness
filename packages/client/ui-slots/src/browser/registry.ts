import type { ComponentType } from 'react';
import type { LocalizedText } from '@mini-harness/platform/presentation';
import { createNotifier } from '@mini-harness/ui-runtime';
import type {
  SlotDeclarations,
  SlotKind,
  SlotScope,
  SlotName,
  CompositionName,
  SlotViewProps,
  Injection,
  LocaleNamespace,
  StoreDefinition,
} from '../index.ts';
import type { SlotView, SlotOutlet } from './composition-types.ts';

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
  inject?: (...args: never[]) => Injection;
  locale?: LocaleNamespace;
  store?: StoreDefinition;
  slots?: Readonly<Record<string, { scope: SlotScope }>>;
  failed?: true;
};
type Selected = SlotView<SlotViewProps, unknown>;
type Declaration = { kind: SlotKind; scope: SlotScope; owner?: Entry };
type RegistrationOptions = Partial<Omit<Entry, 'View' | 'select' | 'inject' | 'failed'>> & {
  select?: (owner: never) => unknown;
  inject?: unknown;
};

function cell(entry: Entry, kind: SlotKind | undefined) {
  switch (kind) {
    case 'keyed':
      if (typeof entry.key !== 'string') throw new Error('Missing keyed contribution key');
      return entry.key;
    case 'list':
      if (typeof entry.id !== 'string') throw new Error('Missing list contribution id');
      return entry.id;
    case 'hoc':
      if (typeof entry.id !== 'string') throw new Error('Missing HOC contribution id');
      return JSON.stringify([entry.key ?? null, entry.id]);
    default:
      return '';
  }
}

/** One ledger; failed ordinary heads abdicate, while chain/HOC failures stay occurrence-local. */
function select(entries: readonly Entry[], kind: SlotKind | undefined) {
  if (!kind) return [];
  const ordered = [...entries].sort((a, b) => a.priority - b.priority);
  if (kind === 'chain') {
    for (const entry of ordered) if (!entry.select) throw new Error('Missing chain selector');
    return ordered;
  }
  const occupied = new Map<string, Set<number>>();
  const elected = new Set<string>();
  const winners: Entry[] = [];
  for (const entry of ordered) {
    const key = cell(entry, kind);
    const priorities = occupied.get(key) ?? new Set<number>();
    if (priorities.has(entry.priority)) throw new Error('Conflicting contribution priority: ' + key);
    priorities.add(entry.priority);
    occupied.set(key, priorities);
    if (entry.failed || elected.has(key)) continue;
    elected.add(key);
    winners.push(entry);
  }
  return winners.sort((a, b) => a.order - b.order);
}

class SlotRecord implements SlotOutlet<SlotViewProps, unknown> {
  declaration?: Declaration;
  entries: readonly Entry[] = [];
  private snapshot: readonly Selected[] = [];
  private readonly active = new Map<Entry, { view: Selected; lifetime: AbortController }>();
  readonly notify: () => void;
  readonly subscribe: ReturnType<typeof createNotifier>['subscribe'];

  constructor(
    readonly name: CompositionName,
    signal: AbortSignal,
    report: (error: unknown) => void,
    private readonly nextId: () => number,
  ) {
    const notifications = createNotifier(signal, report);
    this.subscribe = notifications.subscribe;
    this.notify = notifications.notify;
  }

  get kind() {
    return this.declaration?.kind;
  }
  get scope() {
    return this.declaration?.scope;
  }
  getSnapshot = () => this.snapshot;

  fail(view: Pick<Selected, 'id'>) {
    const entry = [...this.active].find(([, value]) => value.view.id === view.id)?.[0];
    if (!entry) return;
    entry.failed = true;
    this.update(select(this.entries, this.kind));
  }

  failedCells() {
    const live = new Set(select(this.entries, this.kind).map((entry) => cell(entry, this.kind)));
    const failures = new Map<string, number>();
    for (const entry of this.entries) {
      const key = cell(entry, this.kind);
      if (entry.failed && !live.has(key) && !failures.has(key)) failures.set(key, entry.order);
    }
    return failures;
  }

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
      const { View, key, id, children, metadata, registrant, label, select, inject, locale, store, slots } =
        entry;
      const view: Selected = {
        id: this.nextId(),
        key: (this.kind === 'list' || this.kind === 'hoc' ? id : key) ?? '',
        View,
        signal: lifetime.signal,
        scope: this.scope!,
        children,
        ...(metadata === undefined ? {} : { metadata }),
        ...(registrant === undefined ? {} : { registrant }),
        ...(label === undefined ? {} : { label }),
        ...(this.kind === 'hoc' && key !== undefined ? { dispatchKey: key } : {}),
        ...(select === undefined ? {} : { select }),
        ...(inject === undefined ? {} : { inject }),
        ...(locale === undefined ? {} : { locale }),
        ...(store === undefined ? {} : { store }),
        ...(slots === undefined ? {} : { slots }),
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

/** Declarations and entries have one owner. A declaration collapse removes its whole subtree. */
export class SlotCore {
  private readonly records = new Map<CompositionName, SlotRecord>();
  private nextId = 0;

  constructor(
    private readonly signal: AbortSignal,
    private readonly report: (error: unknown) => void,
  ) {
    signal.addEventListener(
      'abort',
      () => {
        for (const record of this.records.values()) this.revoke(record, record.declaration);
      },
      { once: true },
    );
  }

  private record(name: CompositionName) {
    let record = this.records.get(name);
    if (!record) {
      record = new SlotRecord(name, this.signal, this.report, () => this.nextId++);
      this.records.set(name, record);
    }
    return record;
  }

  specification(name: CompositionName) {
    return this.record(name).declaration;
  }
  failedCells(name: CompositionName) {
    return this.record(name).failedCells();
  }

  reportFailure(name: string, view: Pick<Selected, 'id' | 'registrant'>, error: unknown, abdicate: boolean) {
    this.report(
      new Error('Slot contribution failed: ' + name + ' (' + (view.registrant ?? 'unknown') + ')', {
        cause: error,
      }),
    );
    if (abdicate) this.record(name as CompositionName).fail(view);
  }

  declare(name: CompositionName, kind: SlotKind, scope: SlotScope) {
    this.signal.throwIfAborted();
    const record = this.record(name);
    if (record.declaration) throw new Error('Duplicate slot owner: ' + name);
    const declaration = { kind, scope };
    record.declaration = declaration;
    record.notify();
    return () => this.revoke(record, declaration);
  }

  private revoke(record: SlotRecord, declaration: Declaration | undefined) {
    if (!declaration || record.declaration !== declaration) return;
    delete record.declaration;
    const entries = record.entries;
    record.entries = [];
    for (const entry of entries) this.releaseChildren(entry);
    record.update([]);
    record.notify();
  }

  private releaseChildren(entry: Entry) {
    for (const child of Object.keys(entry.children) as SlotName[]) {
      const record = this.record(child);
      if (record.declaration?.owner === entry) this.revoke(record, record.declaration);
    }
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
    this.signal.throwIfAborted();
    if (typeof View !== 'function' && (!View || typeof View !== 'object' || !('$$typeof' in View)))
      throw new Error('Invalid slot component: ' + name);
    const record = this.record(name);
    if (!record.declaration) throw new Error('Slot is not declared: ' + name);
    const children = Object.entries(option?.children ?? {}) as [
      SlotName,
      { kind: SlotKind; scope: SlotScope },
    ][];
    for (const [child] of children) {
      if (child === name || this.record(child).declaration) throw new Error('Duplicate slot owner: ' + child);
    }
    const { select: selector, inject, ...details } = option ?? {};
    if (inject !== undefined && typeof inject !== 'function') throw new Error('Invalid injection: ' + name);
    if (record.kind !== 'factory' && typeof option?.store === 'function')
      throw new Error('An ordinary registration requires a store instance: ' + name);
    const entry: Entry = {
      ...details,
      View: View as View,
      ...(registrant === undefined ? {} : { registrant }),
      priority: option?.priority ?? 0,
      order: option?.order ?? 0,
      children: option?.children ?? {},
      ...(selector === undefined ? {} : { select: selector as (owner: object) => unknown }),
      ...(inject === undefined ? {} : { inject: inject as (...args: never[]) => Injection }),
    };
    const entries = [...record.entries, entry];
    const selected = select(entries, record.kind);
    record.entries = entries;
    for (const [child, spec] of children) this.record(child).declaration = { ...spec, owner: entry };
    record.update(selected);
    for (const [child] of children) this.record(child).notify();
    return () => {
      if (!record.entries.includes(entry)) return;
      record.entries = record.entries.filter((item) => item !== entry);
      this.releaseChildren(entry);
      record.update(select(record.entries, record.kind));
    };
  }
}
