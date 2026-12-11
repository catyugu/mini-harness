import type { ComponentType } from 'react';
import { Service } from 'mini-harness/cordis';
import { KeyedRegistry } from '@mini-harness/ui-runtime/keyed-registry';
import type {
  BoundProps,
  Injection,
  LocaleFace,
  LocaleNamespace,
  PropsLocale,
  SlotMap,
  SlotMetadata,
  SlotChildren,
  SlotOptions,
  SlotKind,
  SlotName,
  SlotOutlet,
  SlotOwnerProps,
  SlotView,
  SlotViewProps,
} from './api.ts';
import { bindView } from './bind.tsx';

type View = ComponentType<SlotViewProps>;

type Entry = { View: View; key: string; order: number; children: SlotChildren; metadata?: unknown };
type SlotKey = string | View;

interface Outlet {
  update(entries: readonly Entry[]): void;
  kind: SlotKind;
  outlet?: SlotOutlet<SlotViewProps, unknown>;
}

export class SlotRegistry {
  private readonly owners = new Map<SlotName, Outlet>();
  private readonly entries = new Map<SlotName, KeyedRegistry<SlotKey, Entry>>();
  private nextId = 0;
  private locale?: LocaleFace;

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
    inject: (owner: P, viewSignal: AbortSignal) => I,
    View: ComponentType<P & BoundProps<I> & PropsLocale<N>>,
    namespace: N,
    children?: SlotChildren,
  ): ComponentType<P> {
    const locale = this.locale;
    if (!locale) throw new Error('A localized view requires the locale service');
    return bindView(inject, View, { face: locale, namespace }, children);
  }

  declare<N extends SlotName>(
    name: N,
    kind: SlotMap[N]['kind'],
  ): SlotOutlet<SlotViewProps & SlotOwnerProps<N>, SlotMetadata<N>> {
    const caller = Service.caller(this);
    const active = new Map<Entry, { view: SlotView<SlotViewProps, unknown>; lifetime: AbortController }>();
    const listeners = new Set<() => void>();
    let snapshot: readonly SlotView<SlotViewProps, unknown>[] = [];
    const owner: Outlet = {
      kind,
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
          const view = {
            id: this.nextId++,
            key: entry.key,
            View: entry.View,
            signal: lifetime.signal,
            children: entry.children,
            ...(entry.metadata === undefined ? {} : { metadata: entry.metadata }),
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
            caller.logger.error(error);
          }
        }
      },
    };
    Service.caller(this).effect(() => {
      if (this.owners.has(name)) throw new Error('Duplicate slot owner: ' + name);
      owner.update(this.selected(name, kind));
      this.owners.set(name, owner);
      return () => {
        this.owners.delete(name);
        owner.update([]);
      };
    });
    const outlet = {
      name,
      kind,
      getSnapshot: () => snapshot,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    owner.outlet = outlet;
    return outlet as SlotOutlet<SlotViewProps & SlotOwnerProps<N>, SlotMetadata<N>>;
  }

  outlet<N extends SlotName>(name: N): SlotOutlet<SlotViewProps & SlotOwnerProps<N>, SlotMetadata<N>> {
    const outlet = this.owners.get(name)?.outlet;
    if (!outlet) throw new Error('Undeclared slot: ' + name);
    return outlet as SlotOutlet<SlotViewProps & SlotOwnerProps<N>, SlotMetadata<N>>;
  }

  register<N extends SlotName>(
    name: N,
    View: ComponentType<SlotViewProps & SlotOwnerProps<N>>,
    ...options: SlotMap[N]['kind'] extends 'keyed' ? [options: SlotOptions<N>] : [options?: SlotOptions<N>]
  ) {
    const option = options[0];
    const key = option?.key;
    if (typeof View !== 'function' && (!View || typeof View !== 'object' || !('$$typeof' in View)))
      throw new Error('Invalid slot component: ' + name);
    return this.add(
      name,
      key ?? (View as View),
      {
        View: View as View,
        key: key ?? '',
        order: option?.order ?? 0,
        children: option?.children ?? [],
        ...(option?.metadata === undefined ? {} : { metadata: option.metadata }),
      },
      option?.priority ?? 0,
    );
  }

  private add(name: SlotName, key: SlotKey, entry: Entry, priority: number) {
    return Service.caller(this).effect(() => {
      const entries = this.entries.get(name) ?? new KeyedRegistry<SlotKey, Entry>();
      const prior = entries.get(key);
      const remove = entries.add(key, entry, priority);
      this.entries.set(name, entries);
      const dispose = () => {
        const previous = entries.get(key);
        remove();
        if (!entries.size) this.entries.delete(name);
        if (previous !== entries.get(key)) this.render(name);
      };
      try {
        if (prior !== entries.get(key)) this.render(name);
      } catch (error) {
        remove();
        if (!entries.size) this.entries.delete(name);
        throw error;
      }
      return dispose;
    });
  }

  private selected(name: SlotName, kind: SlotKind) {
    const entries = [...(this.entries.get(name)?.values() ?? [])].sort((a, b) => a.order - b.order);
    if (kind === 'single' && entries.length > 1) throw new Error('Multiple entries for single slot: ' + name);
    return entries;
  }

  private render(name: SlotName) {
    const owner = this.owners.get(name);
    if (owner) owner.update(this.selected(name, owner.kind));
  }
}
