import type { ViewScope } from '@mini-harness/ui-slots/browser/api';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import { Service, type Context } from 'mini-harness/cordis';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import type {
  JsonValue,
  RightTab,
  RightTabType,
  RightTabActions,
  RightTabCommands,
  RightGuideEntry,
} from './api.ts';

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
  resource?: TabResource;
}
export interface TabItem {
  id: string;
  resourceKey: string;
  title: LocalizedText;
  type: string;
  data: unknown;
  recordSignal: AbortSignal;
  navigation: { revision: number };
  actions: RightTabActions;
  mounted: boolean;
}
export interface GuideItem extends RightGuideEntry {
  providerId: string;
  kind: string;
  identity: string;
}
export interface WorkspacePanelView {
  workspaceId: string;
  scope: ViewScope;
  tabs: readonly TabItem[];
  active: string | undefined;
  open: boolean;
  retained: boolean;
}
export interface PanelView {
  workspaceId: string | undefined;
  scope: ViewScope;
  tabs: readonly TabItem[];
  active: string | undefined;
  open: boolean;
  focus: number;
  panels: readonly WorkspacePanelView[];
  guides: readonly GuideItem[];
}
interface TabResource {
  data: unknown;
  lifetime: AbortController;
  mounted: boolean;
  revision: number;
  holds: Set<symbol>;
  commands: Map<symbol, RightTabCommands>;
  actions: RightTabActions;
  stop?: () => void;
}
interface PanelTabs {
  open: boolean;
  tabs: Tab[];
  active: Tab | undefined;
  scope: ViewScope;
}

const prefix = 'mini-harness-panel-tabs:';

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
  let scope: string | undefined;
  let emptyOpen = false;
  let nextId = 0;
  const { subscribe, notify } = createNotifier(signal, (error) => ctx.logger.error(error));
  let snapshot: PanelView = {
    workspaceId: undefined,
    scope: { kind: 'root' },
    tabs: [],
    active: undefined,
    open: false,
    focus: 0,
    panels: [],
    guides: [],
  };
  const nextTabId = () => 'right-tab-' + ++nextId;
  const current = () => (scope === undefined ? undefined : states.get(scope));
  const panelOpen = () => current()?.open ?? emptyOpen;
  const visible = (panel: PanelTabs) => panel.tabs.filter((tab) => types.has(tab.type) && tab.resource);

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
        scope: { kind: 'root' },
        active: tabs.find((tab) => tab.type === saved?.active?.type && tab.key === saved.active.key),
      };
      states.set(ownerId, panel);
    }
    return panel;
  }
  function persist(ownerId: string, panel: PanelTabs) {
    if (signal.aborted) return;
    const tabs = panel.tabs.flatMap((tab): TabDescriptor[] =>
      tab.descriptor === undefined ? [] : [{ type: tab.type, key: tab.key, data: tab.descriptor }],
    );
    const active = panel.active
      ? (tabs.find((tab) => tab.type === panel.active?.type && tab.key === panel.active.key) ?? tabs.at(-1))
      : undefined;
    localStorage.setItem(
      prefix + ownerId,
      JSON.stringify({
        open: panel.open,
        active: active ? { type: active.type, key: active.key } : null,
        tabs,
      }),
    );
  }
  function release(tab: Tab) {
    const resource = tab.resource;
    if (!resource) return;
    delete tab.resource;
    resource.stop?.();
    resource.lifetime.abort();
    resource.commands.clear();
    resource.holds.clear();
  }
  function remove(panel: PanelTabs, tab: Tab) {
    const index = panel.tabs.indexOf(tab);
    if (index < 0) return;
    panel.tabs.splice(index, 1);
    if (panel.active === tab) panel.active = panel.tabs.at(-1);
    release(tab);
  }
  function closeRecord(ownerId: string, tab: Tab) {
    const panel = states.get(ownerId);
    if (!panel || !tab.resource) return;
    remove(panel, tab);
    persist(ownerId, panel);
    publish(scope === ownerId);
  }
  function selectRecord(ownerId: string, tab?: Tab) {
    const panel = states.get(ownerId);
    if (!panel || (tab && !tab.resource)) return;
    panel.active = tab;
    panel.open = true;
    persist(ownerId, panel);
    publish(scope === ownerId);
  }
  function createResource(ownerId: string, tab: Tab, data: unknown): TabResource {
    const resource: TabResource = {
      data,
      lifetime: new AbortController(),
      mounted: false,
      revision: 0,
      holds: new Set(),
      commands: new Map(),
      actions: {
        close() {
          if (live()) closeRecord(ownerId, tab);
        },
        select() {
          if (live()) selectRecord(ownerId, tab);
        },
        open(target, input) {
          if (live()) target.open({ ...input, owner: ownerId });
        },
        bindCommands(commands, lifetime) {
          if (!live() || lifetime.aborted) return () => {};
          const token = Symbol();
          resource.commands.set(token, commands);
          publish();
          function dispose() {
            lifetime.removeEventListener('abort', dispose);
            resource.lifetime.signal.removeEventListener('abort', dispose);
            if (resource.commands.delete(token) && live()) publish();
          }
          lifetime.addEventListener('abort', dispose, { once: true });
          resource.lifetime.signal.addEventListener('abort', dispose, { once: true });
          return dispose;
        },
      },
    };
    function live() {
      return tab.resource === resource && !signal.aborted && !resource.lifetime.signal.aborted;
    }
    return resource;
  }
  /** Restore validates persistence at its owning type boundary. */
  function restorePanel(panel: PanelTabs, ownerId: string) {
    let removed = false;
    for (const tab of [...panel.tabs]) {
      if (tab.resource || tab.descriptor === undefined) continue;
      const definition = types.get(tab.type);
      if (!definition) continue;
      const data = definition.persistence?.restore(tab.descriptor, ownerId);
      if (data === undefined) {
        remove(panel, tab);
        removed = true;
      } else tab.resource = createResource(ownerId, tab, data);
    }
    if (removed) persist(ownerId, panel);
  }
  function publish(focus = false) {
    if (signal.aborted) return;
    const panels = [...states].map(([workspaceId, panel]): WorkspacePanelView => {
      const tabs = visible(panel);
      const active = panel.active && (tabs.includes(panel.active) ? panel.active : tabs.at(-1));
      if (active && workspaceId === scope && panel.open) active.resource!.mounted = true;
      return {
        workspaceId,
        scope: panel.scope,
        active: active?.id,
        open: panel.open,
        retained: tabs.some((tab) => tab.resource!.holds.size > 0),
        tabs: tabs.map((tab) => {
          const resource = tab.resource!;
          const commands = [...resource.commands.values()].at(-1);
          return {
            id: tab.id,
            resourceKey: tab.key,
            title: types.get(tab.type)!.title(resource.data),
            type: tab.type,
            data: resource.data,
            recordSignal: resource.lifetime.signal,
            mounted: resource.mounted,
            navigation: { revision: resource.revision },
            actions: {
              ...resource.actions,
              ...(commands?.refresh
                ? {
                    refresh: () => {
                      if (!resource.lifetime.signal.aborted)
                        [...resource.commands.values()].at(-1)?.refresh?.();
                    },
                  }
                : {}),
            },
          };
        }),
      };
    });
    const panel = panels.find((panel) => panel.workspaceId === scope);
    snapshot = {
      workspaceId: scope,
      scope: panel?.scope ?? { kind: 'root' },
      tabs: panel?.tabs ?? [],
      active: panel?.active,
      open: panelOpen(),
      focus: snapshot.focus + Number(focus),
      panels,
      guides: [...types].flatMap(([kind, definition]) =>
        (definition.guide?.entries ?? []).map((entry) => ({
          ...entry,
          providerId: definition.guide!.providerId,
          kind,
          identity: JSON.stringify([kind, entry.id]),
        })),
      ),
    };
    panelChanged(focus);
    notify();
  }
  function select(id?: string) {
    if (!scope) return;
    const tab = id === undefined ? undefined : visible(state(scope)).find((tab) => tab.id === id);
    if (id === undefined || tab) selectRecord(scope, tab);
  }
  function setPanel(open: boolean, focus = false) {
    if (panelOpen() === open) return;
    if (scope) {
      const panel = state(scope);
      panel.open = open;
      persist(scope, panel);
    } else emptyOpen = open;
    publish(focus);
  }
  function selectScope(ownerId?: string, sessionId?: string) {
    const nextScope: ViewScope = sessionId ? { kind: 'session', sessionId } : { kind: 'root' };
    const previous = current();
    if (
      scope === ownerId &&
      previous?.scope.kind === nextScope.kind &&
      (nextScope.kind === 'root' ||
        (previous?.scope.kind === 'session' && previous.scope.sessionId === sessionId))
    )
      return;
    if (scope !== ownerId) {
      for (const tab of previous?.tabs ?? [])
        if (tab.resource && !tab.resource.holds.size) tab.resource.mounted = false;
    }
    const open = !scope && emptyOpen;
    emptyOpen = false;
    scope = ownerId;
    if (scope) {
      const panel = state(scope, open);
      panel.scope = nextScope;
      restorePanel(panel, scope);
    }
    void ctx.parallel('layout/tab-scope-changed').catch((error) => ctx.logger.error(error));
    publish();
  }
  function open<T>(type: string, input: RightTab<T>) {
    if (input.signal?.aborted || signal.aborted) return;
    const { owner: ownerId, key, data } = input;
    const panel = state(ownerId);
    restorePanel(panel, ownerId);
    let tab = panel.tabs.find((tab) => tab.type === type && tab.key === key);
    if (!tab) {
      tab = { id: nextTabId(), type, key, descriptor: undefined };
      panel.tabs.push(tab);
    }
    tab.resource ??= createResource(ownerId, tab, data);
    const resource = tab.resource;
    resource.stop?.();
    resource.data = data;
    resource.revision++;
    tab.descriptor = input.signal ? undefined : types.get(type)!.persistence?.save(data);
    if (input.signal) {
      const record = tab;
      const lifetime = input.signal;
      const close = () => {
        if (record.resource === resource) closeRecord(ownerId, record);
      };
      lifetime.addEventListener('abort', close, { once: true });
      resource.stop = () => lifetime.removeEventListener('abort', close);
    } else delete resource.stop;
    selectRecord(ownerId, tab);
  }
  function retain(ownerId: string, id: string, lifetime: AbortSignal) {
    const tab = states.get(ownerId)?.tabs.find((tab) => tab.id === id);
    const resource = tab?.resource;
    if (!resource || lifetime.aborted || resource.lifetime.signal.aborted) return () => {};
    const token = Symbol();
    resource.holds.add(token);
    resource.mounted = true;
    publish();
    function dispose() {
      lifetime.removeEventListener('abort', dispose);
      resource!.lifetime.signal.removeEventListener('abort', dispose);
      if (!resource!.holds.delete(token) || tab?.resource !== resource) return;
      if (scope !== ownerId && !resource!.holds.size) resource!.mounted = false;
      publish();
    }
    lifetime.addEventListener('abort', dispose, { once: true });
    resource.lifetime.signal.addEventListener('abort', dispose, { once: true });
    return dispose;
  }
  function prune(owners: ReadonlySet<string>) {
    if (scope && !owners.has(scope)) selectScope();
    for (const [id, panel] of states) {
      if (owners.has(id)) continue;
      for (const tab of panel.tabs) release(tab);
      states.delete(id);
    }
    for (const key of Object.keys(localStorage))
      if (key.startsWith(prefix) && !owners.has(key.slice(prefix.length))) localStorage.removeItem(key);
    publish();
  }
  signal.addEventListener(
    'abort',
    () => {
      for (const panel of states.values()) for (const tab of panel.tabs) release(tab);
      states.clear();
    },
    { once: true },
  );
  return Service.track({
    subscribe,
    getSnapshot: () => snapshot,
    getPanel: (id: string) => snapshot.panels.find((panel) => panel.workspaceId === id),
    select,
    selectScope,
    prune,
    panelOpen,
    setPanel,
    retain,
    register<T>(type: string, definition: RightTabType<T>) {
      if (!type || types.has(type)) throw new Error('Invalid or duplicate tab type: ' + type);
      if (
        definition.guide &&
        (!definition.guide.providerId ||
          definition.guide.entries.some((entry) => !entry.id) ||
          new Set(definition.guide.entries.map((entry) => entry.id)).size !== definition.guide.entries.length)
      )
        throw new Error('Invalid guide entries: ' + type);
      const owner = Service.caller(this).fiber;
      types.set(type, definition as RightTabType<unknown>);
      owner.effect(() => () => {
        types.delete(type);
        for (const [ownerId, panel] of states) {
          for (const tab of [...panel.tabs]) {
            if (tab.type !== type) continue;
            if (tab.descriptor === undefined) remove(panel, tab);
            else release(tab);
          }
          persist(ownerId, panel);
        }
        publish();
      });
      for (const [id, panel] of states) restorePanel(panel, id);
      publish();
      return {
        open(tab: RightTab<T>) {
          if (!owner.signal.aborted) open(type, tab);
        },
      };
    },
  });
}
