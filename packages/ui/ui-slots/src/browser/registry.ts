import { Service } from 'mini-harness/cordis';
import { KeyedRegistry } from '@mini-harness/ui-runtime/keyed-registry';
import { isValidElement, type ReactElement } from 'react';
import type { SlotEntry, SlotOptions, SlotKind, SlotName, SlotRenderer } from './api.ts';

interface DomEntry {
  type: 'dom';
  order: number;
  render: SlotRenderer;
}
interface ReactEntry extends SlotEntry {
  type: 'react';
  order: number;
}
type Entry = DomEntry | ReactEntry;
type Contribution = ReactElement | HTMLElement | SlotRenderer;
type SlotKey = string | Contribution;

interface Mounted {
  node: HTMLElement;
  release(): void;
}
interface DomOutlet {
  type: 'dom';
  kind: SlotKind;
  place(nodes: readonly HTMLElement[]): void;
  active: Map<DomEntry, Mounted>;
}
interface ReactOutlet {
  type: 'react';
  kind: SlotKind;
}
type Outlet = DomOutlet | ReactOutlet;

const empty: readonly SlotEntry[] = [];

/** The registry selects contributions; React owns their view instances. */
export class SlotRegistry {
  private readonly owners = new Map<SlotName, Outlet>();
  private readonly entries = new Map<SlotName, KeyedRegistry<SlotKey, Entry>>();
  private readonly snapshots = new Map<SlotName, readonly SlotEntry[]>();
  private readonly listeners = new Map<SlotName, Set<() => void>>();
  private nextId = 0;

  declare(name: SlotName, kind: SlotKind = 'list') {
    return this.claim(name, { type: 'react', kind });
  }

  snapshot(name: SlotName): readonly SlotEntry[] {
    return this.snapshots.get(name) ?? empty;
  }

  subscribe(name: SlotName, listener: () => void) {
    const listeners = this.listeners.get(name) ?? new Set();
    this.listeners.set(name, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(name);
    };
  }

  define(
    name: SlotName,
    outlet: HTMLElement | ((nodes: readonly HTMLElement[]) => void),
    kind: SlotKind = 'list',
  ) {
    if (typeof outlet !== 'function' && outlet.childElementCount)
      throw new Error('Slot outlet must start empty: ' + name);
    const place =
      typeof outlet === 'function' ? outlet : (nodes: readonly HTMLElement[]) => placeNodes(outlet, nodes);
    return this.claim(name, { type: 'dom', kind, place, active: new Map() });
  }

  private claim(name: SlotName, owner: Outlet): () => void {
    return Service.caller(this).effect(() => {
      if (this.owners.has(name)) throw new Error('Duplicate slot owner: ' + name);
      this.owners.set(name, owner);
      const dispose = () => {
        this.owners.delete(name);
        if (owner.type === 'react') this.publish(name, empty);
        else {
          for (const [entry, active] of owner.active) this.unmount(owner, entry, active);
          owner.place([]);
        }
      };
      try {
        this.refresh(name);
      } catch (error) {
        dispose();
        throw error;
      }
      return dispose;
    });
  }

  register(
    name: SlotName,
    contribution: Contribution,
    { key, order = 0, priority = 0 }: SlotOptions = {},
  ): () => void {
    return Service.caller(this).effect(() => {
      const entries = this.entries.get(name) ?? new KeyedRegistry<SlotKey, Entry>();
      const entry: Entry = isValidElement(contribution)
        ? { type: 'react', id: ++this.nextId, view: contribution, order }
        : {
            type: 'dom',
            render: typeof contribution === 'function' ? contribution : () => contribution,
            order,
          };
      const identity = key ?? contribution;
      const previous = entries.get(identity);
      const remove = entries.add(identity, entry, priority);
      this.entries.set(name, entries);
      const dispose = () => {
        const prior = entries.get(identity);
        remove();
        if (!entries.size) this.entries.delete(name);
        if (prior !== entries.get(identity)) this.refresh(name);
      };
      try {
        if (previous !== entries.get(identity)) this.refresh(name);
      } catch (error) {
        dispose();
        throw error;
      }
      return dispose;
    });
  }

  private publish(name: SlotName, entries: readonly SlotEntry[]) {
    const previous = this.snapshot(name);
    if (previous.length === entries.length && previous.every((entry, index) => entry === entries[index]))
      return;
    if (entries.length) this.snapshots.set(name, Object.freeze(entries));
    else this.snapshots.delete(name);
    for (const listener of this.listeners.get(name) ?? []) listener();
  }

  private refresh(name: SlotName) {
    const owner = this.owners.get(name);
    if (!owner) return;
    const entries = [...(this.entries.get(name)?.values() ?? [])].sort((a, b) => a.order - b.order);
    if (owner.kind === 'single' && entries.length > 1)
      throw new Error('Multiple entries for single slot: ' + name);
    if (owner.type === 'react') {
      if (!entries.every((entry): entry is ReactEntry => entry.type === 'react'))
        throw new Error('DOM contribution to React slot: ' + name);
      this.publish(name, entries);
    } else {
      if (!entries.every((entry): entry is DomEntry => entry.type === 'dom'))
        throw new Error('React contribution to DOM slot: ' + name);
      this.renderDom(owner, entries);
    }
  }

  private mount(render: SlotRenderer): Mounted {
    const lifetime = new AbortController();
    try {
      const result = render(lifetime.signal);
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

  private unmount(outlet: DomOutlet, entry: DomEntry, active: Mounted) {
    outlet.active.delete(entry);
    active.release();
  }

  private renderDom(owner: DomOutlet, entries: readonly DomEntry[]) {
    const staged = new Map<DomEntry, Mounted>();
    try {
      for (const entry of entries) {
        if (owner.active.has(entry)) continue;
        staged.set(entry, this.mount(entry.render));
      }
    } catch (error) {
      for (const mount of staged.values()) mount.release();
      throw error;
    }
    const visible = new Set(entries);
    for (const [entry, active] of owner.active) if (!visible.has(entry)) this.unmount(owner, entry, active);
    for (const [entry, active] of staged) owner.active.set(entry, active);
    owner.place(entries.map((entry) => owner.active.get(entry)!.node));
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
