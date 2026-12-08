import { mountedView } from './mounted-view.tsx';
import type { ComponentType } from 'react';
import { Service } from 'mini-harness/cordis';
import { KeyedRegistry } from '@mini-harness/ui-runtime/keyed-registry';
import type {
  SlotOptions,
  SlotKind,
  SlotName,
  SlotOutlet,
  SlotRenderer,
  SlotView,
  SlotViewProps,
} from './api.ts';

type View = ComponentType<SlotViewProps>;

type Entry = { View: View; order: number };
type SlotKey = string | HTMLElement | SlotRenderer | View;

interface Outlet {
  update(entries: readonly Entry[]): void;
  kind: SlotKind;
}

export class SlotRegistry {
  private readonly owners = new Map<SlotName, Outlet>();
  private readonly entries = new Map<SlotName, KeyedRegistry<SlotKey, Entry>>();
  private nextId = 0;
  declare(name: SlotName, kind: SlotKind): SlotOutlet {
    const active = new Map<Entry, { view: SlotView; lifetime: AbortController }>();
    const listeners = new Set<() => void>();
    let snapshot: readonly SlotView[] = [];
    this.own(name, {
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
          const view = { id: this.nextId++, View: entry.View, signal: lifetime.signal };
          active.set(entry, { view, lifetime });
          return view;
        });
        if (next.length === snapshot.length && next.every((view, index) => view === snapshot[index])) return;
        snapshot = next;
        for (const notify of listeners) notify();
      },
    });
    return {
      getSnapshot: () => snapshot,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  }

  registerView(name: SlotName, View: View, { key, order = 0, priority = 0 }: SlotOptions = {}) {
    if (typeof View !== 'function' && (!View || typeof View !== 'object' || !('$$typeof' in View)))
      throw new Error('Invalid slot component: ' + name);
    return this.add(name, key ?? View, { View, order }, priority);
  }

  register(
    name: SlotName,
    contribution: HTMLElement | SlotRenderer,
    { key, order = 0, priority = 0 }: SlotOptions = {},
  ): () => void {
    const render = typeof contribution === 'function' ? contribution : () => contribution;
    return this.add(name, key ?? contribution, { View: mountedView(render), order }, priority);
  }

  private own(name: SlotName, owner: Outlet) {
    return Service.caller(this).effect(() => {
      if (this.owners.has(name)) throw new Error('Duplicate slot owner: ' + name);
      owner.update(this.selected(name, owner.kind));
      this.owners.set(name, owner);
      return () => {
        this.owners.delete(name);
        owner.update([]);
      };
    });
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
