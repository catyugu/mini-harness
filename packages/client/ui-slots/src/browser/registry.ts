import type { ComponentType, FunctionComponent } from 'react';
import { Service } from 'mini-harness/cordis';
import { KeyedRegistry } from '@mini-harness/ui-runtime/keyed-registry';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type {
  BoundProps,
  ChainSlotOptions,
  FactoryLocalViews,
  FactoryName,
  FactoryOptions,
  FactoryProps,
  FactoryViewProps,
  Injection,
  LocaleFace,
  LocaleNamespace,
  OccurrenceProps,
  PropsLocale,
  SlotChildren,
  SlotComponentProps,
  SlotEntryKey,
  SlotKind,
  SlotMetadata,
  SlotName,
  SlotNames,
  SlotOptions,
  SlotOutlet,
  SlotProps,
  SlotScope,
  SlotSource,
  SlotView,
  SlotViewProps,
} from './api.ts';
import { bindView } from './bind.tsx';
import type { FactoryDefinition } from './composition.ts';
import { createFactoryView } from './factory.tsx';

type View = ComponentType<never>;
type Spec = { kind: SlotKind; scope: SlotScope; keys?: readonly string[] };
interface Entry {
  View: View;
  id?: string;
  key?: string;
  priority: number;
  order: number;
  metadata?: unknown;
  source?: SlotSource<unknown>;
  select?(owner: SlotViewProps, snapshot: unknown): unknown;
  declarations: SlotChildren;
  children: readonly OutletRecord[];
  lifetime: AbortController;
  signal: AbortSignal;
}
interface Declaration {
  spec: Spec;
  outlet: SlotOutlet<SlotViewProps, unknown>;
  lifetime: AbortController;
  update(): void;
}
interface OutletRecord {
  name: SlotName;
  entries: KeyedRegistry<string, Entry>;
  declaration?: Declaration;
}
interface FactoryRecord extends Observable<FactoryDefinition | undefined> {
  publish(definition?: FactoryDefinition): void;
}
type Registration = {
  id?: string;
  key?: string;
  priority?: number;
  order?: number;
  children?: SlotChildren;
  metadata?: unknown;
  source?: SlotSource<unknown>;
  select?(owner: SlotViewProps, snapshot: unknown): unknown;
};

/** Registration intent belongs to the contributor; render admission belongs to its declaration. */
export class SlotRegistry {
  private readonly records = new Map<SlotName, OutletRecord>();
  private readonly factories = new Map<FactoryName, FactoryRecord>();
  private nextId = 0;
  private locale?: LocaleFace;

  constructor(private readonly signal: AbortSignal) {
    const claims: OutletRecord[] = [];
    this.declare('root', { kind: 'single', scope: 'root' }, claims);
    signal.addEventListener(
      'abort',
      () => {
        for (const record of this.records.values()) {
          this.revoke(record);
          for (const entry of record.entries.all()) entry.lifetime.abort();
          record.entries.clear();
        }
      },
      { once: true },
    );
  }

  installLocale(locale: LocaleFace) {
    Service.caller(this).effect(() => {
      if (this.locale) throw new Error('Locale renderer is already installed');
      this.locale = locale;
      return () => {
        delete this.locale;
      };
    });
  }

  bind<P extends object, I extends Injection, N extends LocaleNamespace>(
    inject: (owner: Observable<P>, viewSignal: AbortSignal) => I,
    View: ComponentType<P & BoundProps<I> & PropsLocale<N>>,
    namespace: N,
  ): FunctionComponent<P> {
    const locale = this.locale;
    if (!locale) throw new Error('A localized view requires the locale service');
    return bindView(inject, View, { face: locale, namespace });
  }

  outlet<N extends SlotName>(name: N): SlotOutlet<SlotProps<N>, SlotMetadata<N>, N> {
    const declaration = this.records.get(name)?.declaration;
    if (!declaration) throw new Error('Undeclared slot: ' + name);
    return {
      ...declaration.outlet,
      name,
      getSnapshot: () =>
        declaration.outlet.getSnapshot() as readonly SlotView<SlotProps<N>, SlotMetadata<N>>[],
    };
  }

  register<N extends SlotNames<'chain'>, S, M>(
    name: N,
    View: ComponentType<SlotProps<N> & { matched: M }>,
    options: ChainSlotOptions<N, S, M>,
  ): () => void;
  register<N extends Exclude<SlotName, SlotNames<'chain'>>, K extends SlotEntryKey<N> = SlotEntryKey<N>>(
    name: N,
    View: ComponentType<SlotComponentProps<N, never, NoInfer<K>>>,
    options: SlotOptions<N, K>,
  ): () => void;
  register(name: SlotName, View: unknown, options: object) {
    const raw = options as Registration;
    const caller = Service.caller(this);
    return caller.effect(() => {
      const record = this.record(name);
      const { priority = 0, order = 0, children = {} } = raw;
      if (!Number.isFinite(priority) || !Number.isFinite(order))
        throw new Error('Slot priority and order must be finite: ' + name);
      if (
        (raw.id !== undefined && (typeof raw.id !== 'string' || !raw.id)) ||
        (raw.key !== undefined && (typeof raw.key !== 'string' || !raw.key))
      )
        throw new Error('Invalid slot contribution identity: ' + name);
      if (typeof View !== 'function' && (!View || typeof View !== 'object' || !('$$typeof' in View)))
        throw new Error('Invalid slot component: ' + name);
      const lifetime = new AbortController();
      const entry: Entry = {
        View: View as View,
        priority,
        order,
        declarations: children,
        children: [],
        lifetime,
        signal: AbortSignal.any([lifetime.signal, caller.fiber.signal]),
        ...(raw.id === undefined ? {} : { id: raw.id }),
        ...(raw.key === undefined ? {} : { key: raw.key }),
        ...(raw.metadata === undefined ? {} : { metadata: raw.metadata }),
        ...(raw.source === undefined ? {} : { source: raw.source }),
        ...(raw.select === undefined ? {} : { select: raw.select }),
      };
      if (record.declaration) this.validateEntry(record.declaration.spec, entry);
      const cell = JSON.stringify([raw.key, raw.id]);
      const remove = record.entries.add(cell, entry, priority);
      const claims: OutletRecord[] = [];
      try {
        if (record.declaration) entry.children = this.declareChildren(children, claims);
      } catch (error) {
        for (const claim of claims.reverse()) this.revoke(claim);
        remove();
        lifetime.abort();
        throw error;
      }
      record.declaration?.update();
      return () => {
        if (lifetime.signal.aborted) return;
        lifetime.abort();
        for (const child of entry.children) this.revoke(child);
        entry.children = [];
        remove();
        record.declaration?.update();
      };
    });
  }

  registerFactory<N extends FactoryName>(
    name: N,
    View: ComponentType<FactoryViewProps<N>>,
    options: FactoryOptions<N>,
  ) {
    const caller = Service.caller(this);
    return caller.effect(() => {
      const record = this.factoryRecord(name);
      if (record.getSnapshot()) throw new Error('Duplicate factory definition: ' + name);
      this.validateScope(options.scope);
      const slots = options.slots as FactoryDefinition['slots'];
      for (const local of Object.values(slots)) this.validateScope(local.scope);
      const claims: OutletRecord[] = [];
      let children: readonly OutletRecord[];
      try {
        children = this.declareChildren(options.children ?? {}, claims);
      } catch (error) {
        for (const claim of claims.reverse()) this.revoke(claim);
        throw error;
      }
      const lifetime = new AbortController();
      const definition: FactoryDefinition = {
        id: this.nextId++,
        View: View as FactoryDefinition['View'],
        scope: options.scope,
        slots,
        children: children.map((child) => child.declaration!.outlet),
        signal: AbortSignal.any([lifetime.signal, caller.fiber.signal]),
      };
      record.publish(definition);
      return () => {
        lifetime.abort();
        for (const child of children) this.revoke(child);
        record.publish();
      };
    });
  }

  factory<N extends FactoryName>(
    name: N,
    components: Partial<FactoryLocalViews<N>> = {},
  ): FunctionComponent<FactoryProps<N> & OccurrenceProps> {
    return createFactoryView(
      this.factoryRecord(name),
      components as Readonly<Record<string, ComponentType<never>>>,
    ) as FunctionComponent<FactoryProps<N> & OccurrenceProps>;
  }

  private factoryRecord(name: FactoryName): FactoryRecord {
    let record = this.factories.get(name);
    if (record) return record;
    let definition: FactoryDefinition | undefined;
    const listeners = new Set<() => void>();
    record = {
      getSnapshot: () => definition,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      publish(next) {
        definition = next;
        for (const notify of listeners) notify();
      },
    };
    this.factories.set(name, record);
    return record;
  }

  private record(name: SlotName) {
    let record = this.records.get(name);
    if (!record) {
      record = { name, entries: new KeyedRegistry<string, Entry>() };
      this.records.set(name, record);
    }
    return record;
  }

  private validateEntry(spec: Spec, entry: Entry) {
    if (spec.kind === 'single') {
      if (entry.id !== undefined || entry.key !== undefined)
        throw new Error('A single slot is one contribution cell');
      return;
    }
    if (spec.kind === 'keyed') {
      if (entry.id !== undefined || !entry.key || (spec.keys && !spec.keys.includes(entry.key)))
        throw new Error('Invalid keyed slot key: ' + entry.key);
      return;
    }
    if (!entry.id) throw new Error('Slot contribution requires a stable id');
    if (spec.kind === 'chain' && !entry.select) throw new Error('Chain contribution requires a selector');
    if (spec.kind !== 'hoc' && entry.key !== undefined)
      throw new Error('Only keyed and hoc slots accept a key');
  }

  private validateScope(scope: SlotScope) {
    if (scope !== 'root' && scope !== 'session' && scope !== 'session-maybe')
      throw new Error('Invalid slot scope: ' + scope);
  }

  private declareChildren(children: SlotChildren, claims: OutletRecord[]) {
    return Object.entries(children).map(([name, spec]) => {
      if (!spec) throw new Error('Missing child slot specification: ' + name);
      return this.declare(name as SlotName, spec, claims);
    });
  }

  private declare(name: SlotName, spec: Spec, claims: OutletRecord[]): OutletRecord {
    const record = this.record(name);
    if (record.declaration) throw new Error('Duplicate slot owner: ' + name);
    if (!['single', 'list', 'keyed', 'chain', 'hoc'].includes(spec.kind))
      throw new Error('Invalid slot kind: ' + name);
    this.validateScope(spec.scope);
    for (const entry of record.entries.all()) this.validateEntry(spec, entry);
    const lifetime = new AbortController();
    const signal = AbortSignal.any([this.signal, lifetime.signal]);
    const active = new Map<Entry, { view: SlotView<SlotViewProps, unknown>; lifetime: AbortController }>();
    const listeners = new Set<() => void>();
    let snapshot: readonly SlotView<SlotViewProps, unknown>[] = [];
    const outlet: SlotOutlet<SlotViewProps, unknown> = {
      name,
      kind: spec.kind,
      scope: spec.scope,
      signal,
      getSnapshot: () => snapshot,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const declaration: Declaration = {
      spec,
      outlet,
      lifetime,
      update: () => {
        let selected: Entry[] = [];
        if (!signal.aborted) {
          if (spec.kind === 'chain') selected = [...record.entries.all()];
          else selected = [...record.entries.values()];
          selected.sort((a, b) => {
            let order = a.order - b.order;
            if (spec.kind === 'chain') order = b.priority - a.priority;
            if (order) return order;
            const left = a.id ?? a.key ?? '';
            const right = b.id ?? b.key ?? '';
            if (left < right) return -1;
            if (left > right) return 1;
            return 0;
          });
        }
        for (const [entry, instance] of active) {
          if (selected.includes(entry)) continue;
          instance.lifetime.abort();
          active.delete(entry);
        }
        const next = selected.map((entry) => {
          const previous = active.get(entry);
          if (previous) return previous.view;
          const lifetime = new AbortController();
          const view: SlotView<SlotViewProps, unknown> = {
            id: this.nextId++,
            identity: entry.id ?? entry.key ?? '',
            priority: entry.priority,
            order: entry.order,
            View: entry.View,
            signal: AbortSignal.any([signal, entry.signal, lifetime.signal]),
            children: entry.children.map((child) => child.declaration!.outlet),
            metadata: entry.metadata,
            ...(entry.key === undefined ? {} : { key: entry.key }),
            ...(entry.source === undefined ? {} : { source: entry.source }),
            ...(entry.select === undefined ? {} : { select: entry.select }),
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
            console.error(error);
          }
        }
      },
    };
    record.declaration = declaration;
    claims.push(record);
    for (const entry of record.entries.all())
      entry.children = this.declareChildren(entry.declarations, claims);
    declaration.update();
    return record;
  }

  private revoke(record: OutletRecord) {
    const declaration = record.declaration;
    if (!declaration) return;
    delete record.declaration;
    declaration.lifetime.abort();
    for (const entry of record.entries.all()) {
      for (const child of entry.children) this.revoke(child);
      entry.children = [];
    }
    declaration.update();
  }
}
