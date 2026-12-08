import { createElement, type ComponentType, type ReactElement } from 'react';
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
  descriptor: JsonValue | undefined;
  resource: TabResource | undefined;
}

type RenderTab = (props: Omit<RightTabViewProps<never>, 'data'>) => ReactElement;

interface MountedTab {
  id: string;
  render: RenderTab;
  signal: AbortSignal;
}

interface PanelView {
  scope: string | undefined;
  tabs: readonly { id: string; title: string }[];
  views: readonly MountedTab[];
  active: string | undefined;
  entries: readonly [id: string, entry: RightPanelEntry][];
  open: boolean;
}

interface TabResource {
  title(): string;
  render: RenderTab;
  lifetime: AbortController | undefined;
  stop: (() => void) | undefined;
}

function bind<T>(definition: RightTabType<T>, data: T): TabResource {
  return {
    title: () => definition.title(data),
    render: (props) => createElement(definition.View, { ...props, data }),
    lifetime: undefined,
    stop: undefined,
  };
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
  const types = new Map<string, (data: JsonValue, scope: string) => TabResource | undefined>();
  const entries = new Map<string, RightPanelEntry>();
  let scope: string | undefined;
  let emptyOpen = false;
  let nextId = 0;
  const listeners = new Set<() => void>();
  let focusRequested = false;
  let snapshot: PanelView = {
    scope: undefined,
    active: undefined,
    tabs: [],
    views: [],
    entries: [],
    open: false,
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
          resource: undefined,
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
      const restore = types.get(tab.type);
      if (!restore) continue;
      tab.resource = restore(tab.descriptor, owner);
      if (!tab.resource) {
        remove(panel, tab);
        removed = true;
      }
    }
    if (removed) persist(owner, panel);
  }

  function activeTab(panel: PanelTabs, tabs = visible(panel)) {
    return panel.active && (tabs.find((tab) => tab === panel.active) ?? tabs.at(-1));
  }

  function present(focus = false) {
    focusRequested ||= focus;
    const panel = current();
    const active = panel?.open && activeTab(panel);
    if (active) active.resource.lifetime ??= new AbortController();
    publish();
  }

  function publish() {
    if (signal.aborted) return;
    const panel = current();
    const tabs = panel ? visible(panel) : [];
    const active = panel && activeTab(panel, tabs);
    const views = tabs.flatMap(({ id, resource }): MountedTab[] =>
      resource.lifetime ? [{ id, render: resource.render, signal: resource.lifetime.signal }] : [],
    );

    snapshot = {
      scope,
      tabs: tabs.map(({ id, resource }) => ({ id, title: resource.title() })),
      views,
      active: active?.id,
      entries: scope ? [...entries].sort(([, a], [, b]) => (a.order ?? 0) - (b.order ?? 0)) : [],
      open: panelOpen(),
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
    present(true);
  }

  function close(id: string) {
    if (!scope) return;
    const panel = state(scope);
    const tab = panel.tabs.find((item) => item.id === id);
    if (!tab) return;
    remove(panel, tab);
    persist(scope, panel);
    present(true);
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
    if (!open) focusRequested = false;
    panelChanged(focus);
    present();
  }

  function selectScope(ownerId?: string) {
    if (scope === ownerId) return;
    for (const tab of current()?.tabs ?? []) unmount(tab);
    const open = !scope && emptyOpen;
    emptyOpen = false;
    scope = ownerId;
    focusRequested = false;
    if (scope) restorePanel(state(scope, open), scope);
    void ctx.parallel('layout/tab-scope-changed').catch((error) => ctx.logger.error(error));
    panelChanged(false);
    present();
  }

  function unmount(tab: Tab) {
    const resource = tab.resource;
    if (!resource?.lifetime) return;
    resource.lifetime.abort();
    resource.lifetime = undefined;
  }

  function open<T>(
    type: string,
    definition: RightTabType<T>,
    { owner: ownerId, key, data, signal }: RightTab<T>,
  ) {
    if (signal?.aborted) return;
    const target = state(ownerId);
    restorePanel(target, ownerId);
    let tab = target.tabs.find((item) => item.type === type && item.key === key);
    if (!tab) {
      const descriptor = signal ? undefined : definition.persistence?.save(data);
      const resource = bind(definition, data);
      const created: Tab = { id: nextTabId(), type, key, resource, descriptor };
      tab = created;
      target.tabs.push(tab);
      if (signal) {
        const close = () => {
          remove(target, created);
          persist(ownerId, target);
          if (scope === ownerId) present();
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
      present(true);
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
    tab.resource = undefined;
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
  const inspectorType: RightTabType<{ title: string; View: ComponentType<{ signal: AbortSignal }> }> = {
    title: (data) => data.title,
    View({ data, signal }) {
      return createElement(data.View, { signal });
    },
  };

  return Service.track({
    subscribe,
    getSnapshot,
    takeFocus() {
      const requested = focusRequested;
      focusRequested = false;
      return requested;
    },
    select,
    close,
    selectScope,
    prune,
    panelOpen,
    setPanel,
    register<T>(type: string, definition: RightTabType<T>) {
      if (!type || type === inspector || types.has(type))
        throw new Error('Invalid or duplicate tab type: ' + type);
      const owner = Service.caller(this).fiber;
      types.set(type, (descriptor, scope) => {
        const data = definition.persistence?.restore(descriptor, scope);
        return data === undefined ? undefined : bind(definition, data);
      });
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
        present();
      });
      const panel = current();
      if (scope && panel) restorePanel(panel, scope);
      present();
      return {
        open(tab: RightTab<T>) {
          if (!owner.signal.aborted) open(type, definition, tab);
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
