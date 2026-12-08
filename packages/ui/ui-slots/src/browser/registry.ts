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

type Entry = { order: number } & ({ View: View } | { render: SlotRenderer });
type SlotKey = string | HTMLElement | SlotRenderer | View;

interface Mounted {
  node: HTMLElement;
  release(): void;
}

interface Outlet {
  update(entries: readonly Entry[]): void;
  kind: SlotKind;
}

export interface SlotPortal extends SlotView {
  target: HTMLElement;
}

export class SlotRegistry {
  private readonly owners = new Map<SlotName, Outlet>();
  private readonly entries = new Map<SlotName, KeyedRegistry<SlotKey, Entry>>();
  private nextId = 0;
  private readonly portals = new Set<SlotPortal>();
  private readonly portalListeners = new Set<() => void>();
  private portalSnapshot: readonly SlotPortal[] = [];

  getPortals = () => this.portalSnapshot;

  subscribePortals = (listener: () => void) => {
    this.portalListeners.add(listener);
    return () => this.portalListeners.delete(listener);
  };

  private publishPortals() {
    this.portalSnapshot = [...this.portals];
    for (const notify of this.portalListeners) notify();
  }

  declare(name: SlotName, kind: SlotKind): SlotOutlet {
    const active = new Map<Entry, { view: SlotView; lifetime: AbortController }>();
    const listeners = new Set<() => void>();
    let snapshot: readonly SlotView[] = [];
    this.own(name, {
      kind,
      update: (entries) => {
        if (entries.some((entry) => !('View' in entry)))
          throw new Error('Slot requires a component contribution: ' + name);
        for (const [entry, instance] of active) {
          if (entries.includes(entry)) continue;
          instance.lifetime.abort();
          active.delete(entry);
        }
        const next = entries.map((entry) => {
          const previous = active.get(entry);
          if (previous) return previous.view;
          const lifetime = new AbortController();
          const view = { id: this.nextId++, View: (entry as { View: View }).View, signal: lifetime.signal };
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

  define(
    name: SlotName,
    outlet: HTMLElement | ((nodes: readonly HTMLElement[]) => void),
    kind: SlotKind = 'list',
  ): () => void {
    if (typeof outlet !== 'function' && outlet.childElementCount)
      throw new Error('Slot outlet must start empty: ' + name);
    const place =
      typeof outlet === 'function' ? outlet : (nodes: readonly HTMLElement[]) => placeNodes(outlet, nodes);
    const active = new Map<Entry, Mounted>();
    return this.own(name, {
      kind,
      update: (entries) => {
        const visible = new Set(entries);
        const staged = new Map<Entry, Mounted>();
        try {
          for (const entry of entries) {
            if (active.has(entry)) continue;
            staged.set(entry, this.mount(entry));
          }
        } catch (error) {
          for (const mount of staged.values()) mount.release();
          throw error;
        }
        for (const [entry, mount] of active) {
          if (visible.has(entry)) continue;
          active.delete(entry);
          mount.release();
        }
        for (const [entry, mount] of staged) active.set(entry, mount);
        place(entries.map((entry) => active.get(entry)!.node));
      },
    });
  }

  register(
    name: SlotName,
    contribution: HTMLElement | SlotRenderer,
    { key, order = 0, priority = 0 }: SlotOptions = {},
  ): () => void {
    const render = typeof contribution === 'function' ? contribution : () => contribution;
    return this.add(name, key ?? contribution, { render, order }, priority);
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

  private mount(entry: Entry): Mounted {
    const lifetime = new AbortController();
    if ('View' in entry) {
      const node = document.createElement('div');
      node.className = 'slot-portal';
      const portal = { id: this.nextId++, View: entry.View, signal: lifetime.signal, target: node };
      this.portals.add(portal);
      this.publishPortals();
      return {
        node,
        release: () => {
          lifetime.abort();
          this.portals.delete(portal);
          this.publishPortals();
          node.remove();
        },
      };
    }
    try {
      const result = entry.render(lifetime.signal);
      const mount = 'node' in result ? result : { node: result };
      return {
        node: mount.node,
        release: () => {
          lifetime.abort();
          try {
            mount.dispose?.();
          } catch (error) {
            console.error('Slot cleanup failed', error);
          } finally {
            mount.node.remove();
          }
        },
      };
    } catch (error) {
      lifetime.abort();
      throw error;
    }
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

function placeNodes(container: HTMLElement, nodes: readonly HTMLElement[]) {
  const desired = new Set<Element>(nodes);
  for (const child of Array.from(container.children)) if (!desired.has(child)) child.remove();
  nodes.forEach((node, index) => {
    const current = container.children[index];
    if (current !== node) container.insertBefore(node, current ?? null);
  });
}
