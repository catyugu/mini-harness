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

interface Tab extends TabIdentity {
  id: string;
  descriptor?: JsonValue;
  resource?: TabResource;
}

interface MountedTab {
  id: string;
  View: ComponentType<RightTabViewProps<unknown>>;
  data: unknown;
  signal: AbortSignal;
  scope: string;
}

interface PanelView {
  scope: string | undefined;
  tabs: readonly { id: string; title: string }[];
  views: readonly MountedTab[];
  active: string | undefined;
  entries: readonly [id: string, entry: RightPanelEntry][];
  open: boolean;
  focus: number;
}

interface TabResource {
  definition: RightTabType<unknown>;
  data: unknown;
  lifetime?: AbortController;
  stop?: () => void;
}

interface PanelTabs {
  open: boolean;
  tabs: Tab[];
  active: Tab | undefined;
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
  const types = new Map<string, RightTabType<unknown>>();
  const entries = new Map<string, RightPanelEntry>();
  let scope: string | undefined;
  let emptyOpen = false;
  let nextId = 0;
  const listeners = new Set<() => void>();
  let snapshot: PanelView = {
    scope: undefined,
    active: undefined,
    tabs: [],
    views: [],
    entries: [],
    open: false,
    focus: 0,
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const getSnapshot = () => snapshot;
  const nextTabId = () => 'right-tab-' + ++nextId;

  function state(ownerId: string, initiallyOpen = false): PanelTabs {
    let panel = states.get(ownerId);
    if (!panel) {
      const saved = readPanel(ownerId);
      const tabs = (saved?.tabs ?? []).map(
        ({ type, key, data }): Tab => ({
          id: nextTabId(),
          type,
          key,
          descriptor: data,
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
      tab.descriptor === undefined ? [] : [{ type: tab.type, key: tab.key, data: tab.descriptor }],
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
    return panel.tabs.filter((tab): tab is Tab & { resource: TabResource } => tab.resource !== undefined);
  }

  /** Only an explicit restoration transition can reject a persisted descriptor. */
  function restorePanel(panel: PanelTabs, owner: string) {
    let removed = false;
    for (const tab of [...panel.tabs]) {
      if (tab.resource || tab.descriptor === undefined) continue;
      const definition = types.get(tab.type);
      if (!definition) continue;
      const data = definition.persistence?.restore(tab.descriptor, owner);
      if (data === undefined) {
        remove(panel, tab);
        removed = true;
      } else {
        tab.resource = { data, definition };
      }
    }
    if (removed) persist(owner, panel);
  }

  function publish(focus = false) {
    if (signal.aborted) return;
    const panel = current();
    const tabs = panel ? visible(panel) : [];
    const selected = panel?.active;
    const active = selected && (tabs.find((tab) => tab === selected) ?? tabs.at(-1));
    if (active && panelOpen()) active.resource.lifetime ??= new AbortController();
    const views: MountedTab[] = [];
    if (scope)
      for (const {
        id,
        resource: { data, definition, lifetime },
      } of tabs) {
        if (lifetime) views.push({ id, data, View: definition.View, signal: lifetime.signal, scope });
      }

    snapshot = {
      scope,
      tabs: tabs.map(({ id, resource }) => ({ id, title: resource.definition.title(resource.data) })),
      views,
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
    const resource = tab.resource;
    if (!resource?.lifetime) return;
    resource.lifetime.abort();
    delete resource.lifetime;
  }

  function open(
    type: string,
    definition: RightTabType<unknown>,
    { owner: ownerId, key, data, signal }: RightTab<unknown>,
  ) {
    if (signal?.aborted) return;
    const target = state(ownerId);
    restorePanel(target, ownerId);
    let tab = target.tabs.find((item) => item.type === type && item.key === key);
    if (!tab) {
      const descriptor = signal ? undefined : definition.persistence?.save(data);
      const resource: TabResource = { data, definition };
      const created: Tab = { id: nextTabId(), type, key, resource };
      if (descriptor !== undefined) created.descriptor = descriptor;
      tab = created;
      target.tabs.push(tab);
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
    tab.resource?.stop?.();
    unmount(tab);
    delete tab.resource;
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
  const inspectorType: RightTabType<unknown> = {
    title: (data) => (data as { title: string }).title,
    View({ data, signal }) {
      const { View } = data as { View: ComponentType<{ signal: AbortSignal }> };
      return createElement(View, { signal });
    },
  };
  types.set(inspector, inspectorType);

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
      const binding = definition as RightTabType<unknown>;
      types.set(type, binding);
      owner.effect(() => () => {
        types.delete(type);
        for (const [ownerId, target] of states) {
          let removed = false;
          for (const tab of [...target.tabs]) {
            if (tab.type !== type) continue;
            if (tab.descriptor === undefined) {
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
          if (!owner.signal.aborted) open(type, binding, tab);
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
      open(inspector, inspectorType, { owner: scope, key, data: { title, View }, signal });
    },
  });
}
