import { createElement, type ComponentType } from 'react';
import { Service, type Context } from 'mini-harness/cordis';
import type { JsonValue, RightPanelEntry, RightTab, RightTabType, RightTabViewProps } from './api.ts';

interface TabIdentity {
  type: string;
  key: string;
}

interface TabDescriptor extends TabIdentity {
  data: JsonValue;
}

type Tab = TabIdentity & { id: string } & ({ kind: 'persistent'; data: JsonValue } | { kind: 'temporary' });

export interface TabView {
  View: ComponentType<RightTabViewProps<unknown>>;
  props: Omit<RightTabViewProps<unknown>, 'active'>;
}

interface TabItem {
  id: string;
  title: string;
  view?: TabView;
}

interface PanelView {
  scope?: string;
  tabs: readonly TabItem[];
  active?: string;
  entries: readonly [id: string, entry: RightPanelEntry][];
  open: boolean;
  focus: number;
}

interface TabResource {
  data: unknown;
  view?: TabView & { release(): void };
  stop?: () => void;
}

interface PanelTabs {
  open: boolean;
  tabs: Tab[];
  active?: Tab;
}

const prefix = 'mini-harness-panel-tabs:';
const inspector = '$inspector';

function readPanel(ownerId: string) {
  const key = prefix + ownerId;
  const raw = localStorage.getItem(key);
  if (raw === null) return;
  const isIdentity = (value: unknown): value is TabIdentity =>
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    'key' in value &&
    typeof value.key === 'string';
  const isDescriptor = (value: unknown): value is TabDescriptor => isIdentity(value) && 'data' in value;
  try {
    const { open, tabs, active } = JSON.parse(raw);
    if (
      typeof open === 'boolean' &&
      Array.isArray(tabs) &&
      tabs.every(isDescriptor) &&
      new Set(tabs.map(({ type, key }) => JSON.stringify([type, key]))).size === tabs.length &&
      (active === null || isIdentity(active))
    )
      return { open, tabs, active };
  } catch {
    // Discard unreadable data at the storage boundary.
  }
  localStorage.removeItem(key);
}

export function createRightTabs(panelChanged: (focus: boolean) => void, ctx: Context) {
  const signal = ctx.fiber.signal;
  const states = new Map<string, PanelTabs>();
  const resources = new Map<Tab, TabResource>();
  const types = new Map<string, RightTabType<unknown>>();
  const entries = new Map<string, RightPanelEntry>();
  let scope: string | undefined;
  let emptyOpen = false;
  let nextId = 0;
  const listeners = new Set<() => void>();
  let snapshot: PanelView = { tabs: [], entries: [], open: false, focus: 0 };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const getSnapshot = () => snapshot;
  const nextTabId = () => 'right-tab-' + ++nextId;

  function state(ownerId: string, initiallyOpen = false) {
    let panel = states.get(ownerId);
    if (!panel) {
      const saved = readPanel(ownerId);
      const tabs = (saved?.tabs ?? []).map(
        ({ type, key, data }): Tab => ({
          id: nextTabId(),
          type,
          key,
          kind: 'persistent',
          data,
        }),
      );
      panel = {
        open: saved?.open ?? initiallyOpen,
        tabs,
        active: tabs.find((tab) => tab.type === saved?.active?.type && tab.key === saved.active.key),
      };
      states.set(ownerId, panel);
    }
    return panel;
  }

  function persist(ownerId: string, panel: PanelTabs) {
    if (signal.aborted) return;
    const descriptions = panel.tabs.flatMap((tab): TabDescriptor[] =>
      tab.kind === 'persistent' ? [{ type: tab.type, key: tab.key, data: tab.data }] : [],
    );
    const active = panel.active
      ? (descriptions.find((tab) => tab.type === panel.active?.type && tab.key === panel.active.key) ??
        descriptions.at(-1))
      : undefined;
    localStorage.setItem(
      prefix + ownerId,
      JSON.stringify({
        open: panel.open,
        active: active ? { type: active.type, key: active.key } : null,
        tabs: descriptions,
      }),
    );
  }

  const current = () => (scope === undefined ? undefined : states.get(scope));
  const panelOpen = () => current()?.open ?? emptyOpen;
  function visible(panel: PanelTabs) {
    return panel.tabs.filter((tab) => types.has(tab.type) && resources.has(tab));
  }

  /** Only an explicit restoration transition can reject a persisted descriptor. */
  function restorePanel(panel: PanelTabs, owner: string) {
    let removed = false;
    for (const tab of [...panel.tabs]) {
      if (tab.kind !== 'persistent' || resources.has(tab)) continue;
      const definition = types.get(tab.type);
      if (!definition) continue;
      const data = definition.persistence?.restore(tab.data, owner);
      if (data === undefined) {
        remove(panel, tab);
        removed = true;
      } else {
        resources.set(tab, { data });
      }
    }
    if (removed) persist(owner, panel);
  }

  function publish(focus = false) {
    if (signal.aborted) return;
    const panel = current();
    const tabs = panel ? visible(panel) : [];
    const selected = panel?.active;
    const active = selected && (tabs.includes(selected) ? selected : tabs.at(-1));
    if (active && scope && panelOpen()) {
      const resource = resources.get(active)!;
      if (!resource.view) {
        const controller = new AbortController();
        const definition = types.get(active.type)!;
        resource.view = {
          View: definition.View,
          props: { data: resource.data, scope, signal: controller.signal },
          release: () => controller.abort(),
        };
      }
    }

    snapshot = {
      scope,
      tabs: tabs.map((tab) => {
        const definition = types.get(tab.type)!;
        const resource = resources.get(tab)!;
        return { id: tab.id, title: definition.title(resource.data), view: resource.view };
      }),
      active: active?.id,
      entries: scope ? [...entries].sort(([, a], [, b]) => (a.order ?? 0) - (b.order ?? 0)) : [],
      open: panelOpen(),
      focus: snapshot.focus + Number(focus),
    };
    for (const notify of listeners) notify();
  }

  function select(id?: string) {
    if (!scope) return;
    const panel = state(scope);
    const tab = id === undefined ? undefined : visible(panel).find((item) => item.id === id);
    if (id !== undefined && !tab) return;
    if (panel.active !== tab) {
      panel.active = tab;
      persist(scope, panel);
    }
    publish(true);
  }

  function close(id: string) {
    if (!scope) return;
    const panel = state(scope);
    const tab = panel.tabs.find((item) => item.id === id);
    if (!tab) return;
    remove(panel, tab);
    persist(scope, panel);
    publish(true);
  }

  function setPanel(open: boolean, focus = false) {
    if (panelOpen() === open) return;
    if (scope) {
      const panel = state(scope);
      panel.open = open;
      persist(scope, panel);
    } else {
      emptyOpen = open;
    }
    panelChanged(focus);
    publish();
  }

  function selectScope(ownerId?: string) {
    if (scope === ownerId) return;
    for (const tab of current()?.tabs ?? []) unmount(tab);
    const open = !scope && emptyOpen;
    emptyOpen = false;
    scope = ownerId;
    if (scope) restorePanel(state(scope, open), scope);
    void ctx.parallel('layout/tab-scope-changed').catch((error) => ctx.logger.error(error));
    panelChanged(false);
    publish();
  }

  function unmount(tab: Tab) {
    const resource = resources.get(tab);
    if (!resource?.view) return;
    resource.view.release();
    resource.view = undefined;
  }

  function open<T>(type: string, { owner: ownerId, key, data, signal }: RightTab<T>) {
    if (signal?.aborted) return;
    const target = state(ownerId);
    restorePanel(target, ownerId);
    let tab = target.tabs.find((item) => item.type === type && item.key === key);
    if (!tab) {
      const descriptor = signal ? undefined : types.get(type)!.persistence?.save(data);
      const identity = { id: nextTabId(), type, key };
      const created: Tab =
        descriptor === undefined
          ? { ...identity, kind: 'temporary' }
          : { ...identity, kind: 'persistent', data: descriptor };
      tab = created;
      target.tabs.push(tab);
      const resource: TabResource = { data };
      resources.set(tab, resource);
      if (signal) {
        const close = () => {
          remove(target, created);
          persist(ownerId, target);
          if (scope === ownerId) publish();
        };
        signal.addEventListener('abort', close, { once: true });
        resource.stop = () => signal.removeEventListener('abort', close);
      }
    }
    if (target.active !== tab || !target.open) {
      target.active = tab;
      target.open = true;
      persist(ownerId, target);
    }
    if (scope === ownerId) {
      panelChanged(true);
      publish(true);
    }
  }

  function remove(panel: PanelTabs, tab: Tab) {
    panel.tabs.splice(panel.tabs.indexOf(tab), 1);
    if (panel.active === tab) panel.active = panel.tabs.at(-1);
    release(tab);
  }

  function release(tab: Tab) {
    resources.get(tab)?.stop?.();
    unmount(tab);
    resources.delete(tab);
  }

  function prune(owners: ReadonlySet<string>) {
    if (scope && !owners.has(scope)) selectScope();
    for (const [id, target] of states) {
      if (owners.has(id)) continue;
      for (const tab of target.tabs) release(tab);
      states.delete(id);
    }
    for (const key of Object.keys(localStorage))
      if (key.startsWith(prefix) && !owners.has(key.slice(prefix.length))) localStorage.removeItem(key);
  }

  signal.addEventListener(
    'abort',
    () => {
      for (const target of states.values()) for (const tab of target.tabs) release(tab);
      states.clear();
    },
    { once: true },
  );
  types.set(inspector, {
    title: (data) => (data as { title: string }).title,
    View({ data, signal }) {
      const { View } = data as { View: ComponentType<{ signal: AbortSignal }> };
      return createElement(View, { signal });
    },
  });

  return Service.track({
    subscribe,
    getSnapshot,
    select,
    close,
    selectScope,
    prune,
    panelOpen,
    setPanel,
    register<T>(type: string, definition: RightTabType<T>) {
      if (!type || types.has(type)) throw new Error('Invalid or duplicate tab type: ' + type);
      const owner = Service.caller(this).fiber;
      types.set(type, definition as RightTabType<unknown>);
      owner.effect(() => () => {
        types.delete(type);
        for (const [ownerId, target] of states) {
          let removed = false;
          for (const tab of [...target.tabs]) {
            if (tab.type !== type) continue;
            if (tab.kind === 'temporary') {
              remove(target, tab);
              removed = true;
            } else {
              release(tab);
            }
          }
          if (removed) persist(ownerId, target);
        }
        publish();
      });
      const panel = current();
      if (scope && panel) restorePanel(panel, scope);
      publish();
      return {
        open(tab: RightTab<T>) {
          if (!owner.signal.aborted) open(type, tab);
        },
      };
    },
    contribute(id: string, entry: RightPanelEntry) {
      Service.caller(this).effect(() => {
        if (entries.has(id)) throw new Error('Duplicate panel entry: ' + id);
        entries.set(id, entry);
        publish();
        return () => {
          entries.delete(id);
          publish();
        };
      }, 'Panel entry: ' + id);
    },
    inspect(title: string, View: ComponentType<{ signal: AbortSignal }>, lifetime: AbortSignal) {
      if (!scope) return;
      const owner = Service.caller(this).fiber;
      const key = String(owner.uid);
      const signal = AbortSignal.any([owner.signal, lifetime]);
      if (signal.aborted) return;
      const panel = state(scope);
      const previous = panel.tabs.find((tab) => tab.type === inspector && tab.key === key);
      if (previous) remove(panel, previous);
      open(inspector, { owner: scope, key, data: { title, View }, signal });
    },
  });
}
