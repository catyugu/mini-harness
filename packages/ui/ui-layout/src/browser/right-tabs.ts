import { icon } from '@mini-harness/ui-primitives/icons';
import { button, iconButton } from '@mini-harness/ui-primitives/primitives';
import { Service } from 'mini-harness/cordis';
import type { JsonValue, RightPanelEntry, RightTab, RightTabType } from './api.ts';

interface TabIdentity {
  type: string;
  key: string;
}

interface TabDescriptor extends TabIdentity {
  data: JsonValue;
}

type Tab = TabIdentity & { id: string } & ({ kind: 'persistent'; data: JsonValue } | { kind: 'temporary' });

interface MountedView {
  node: HTMLElement;
  controller: AbortController;
}

interface TabResource {
  data: unknown;
  view?: MountedView;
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

export function createRightTabs(
  view: {
    root: HTMLElement;
    bar: HTMLElement;
    start: HTMLButtonElement;
    body: HTMLElement;
    toggle: HTMLButtonElement;
  },
  panelChanged: (focus: boolean) => void,
  signal: AbortSignal,
) {
  const states = new Map<string, PanelTabs>();
  const resources = new Map<Tab, TabResource>();
  const types = new Map<string, RightTabType<unknown>>();
  const entries = new Set<RightPanelEntry>();
  const scopeChanges = new EventTarget();
  let scope: string | undefined;
  let emptyOpen = false;
  let nextId = 0;
  let shown: HTMLElement | undefined;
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
  const home = document.createElement('div');
  home.className = 'right-start';
  const menu = document.createElement('div');
  menu.className = 'right-start-menu';
  home.append(menu);
  const homeTitle = document.createElement('span');
  homeTitle.className = 'right-start-title';
  homeTitle.textContent = 'Start';
  const { bar, start } = view;
  bar.before(homeTitle);
  view.body.append(home);

  let activeItem: HTMLElement | undefined;
  function revealActiveTab() {
    if (!activeItem || !panelOpen() || !bar.clientWidth) return;
    const bounds = bar.getBoundingClientRect();
    const tab = activeItem.getBoundingClientRect();
    if (tab.left < bounds.left) bar.scrollLeft += Math.floor(tab.left - bounds.left);
    else if (tab.right > bounds.right) bar.scrollLeft += Math.ceil(tab.right - bounds.right);
  }

  let barWidth = bar.clientWidth;
  const resize = new ResizeObserver(() => {
    const width = bar.clientWidth;
    if (width === barWidth) return;
    barWidth = width;
    revealActiveTab();
  });
  resize.observe(bar);
  signal.addEventListener('abort', () => resize.disconnect(), { once: true });

  start.onclick = () => {
    const panel = current();
    if (!scope || !panel?.active) return;
    panel.active = undefined;
    persist(scope, panel);
    render(true);
  };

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

  function render(focus = false) {
    if (signal.aborted) return;
    const owner = scope;
    const panel = current();
    const tabs = owner && panel ? visible(panel) : [];
    const selected = panel?.active;
    const active = selected && (tabs.includes(selected) ? selected : tabs.at(-1));
    const scrollLeft = bar.scrollLeft;
    const scrollWidth = bar.scrollWidth;
    const focused = document.activeElement;
    const restoreFocusId = focused && bar.contains(focused) ? focused.id : undefined;
    activeItem = undefined;
    bar.replaceChildren(
      ...tabs.map((tab) => {
        const definition = types.get(tab.type)!;
        const title = definition.title(resources.get(tab)!.data);
        const item = document.createElement('div');
        item.className = 'right-tab';
        const select = button(title, 'quiet');
        select.id = tab.id + '-select';
        select.title = title;
        select.setAttribute('role', 'tab');
        select.setAttribute('aria-selected', String(tab === active));
        select.setAttribute('aria-controls', tab.id);
        select.tabIndex = tab === active || (!active && tab === tabs[0]) ? 0 : -1;
        select.onclick = () => activate(tab);
        const close = iconButton('Close tab ' + title, 'close');
        close.id = tab.id + '-close';
        close.onclick = () => {
          if (!panel || !owner) return;
          remove(panel, tab);
          persist(owner, panel);
          render(true);
        };
        if (tab === active) activeItem = item;
        item.append(select, close);
        return item;
      }),
    );
    start.hidden = tabs.length === 0;
    home.hidden = Boolean(active);
    homeTitle.hidden = Boolean(active);
    menu.replaceChildren(
      ...(owner
        ? [...entries]
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
            .map((entry) => {
              const card = button('');
              const label = document.createElement('span');
              const title = document.createElement('strong');
              title.textContent = entry.title;
              const description = document.createElement('small');
              description.textContent = entry.description;
              label.append(title, description);
              card.append(icon(entry.icon), label);
              card.onclick = () => entry.open(owner);
              return card;
            })
        : []),
    );
    if (owner)
      for (const tab of tabs) {
        const resource = resources.get(tab)!;
        if (!resource.view && tab === active && panelOpen()) mount(tab, owner);
        if (resource.view) resource.view.node.hidden = tab !== active;
      }
    const revealed = panelOpen() && active ? resources.get(active)?.view?.node : undefined;
    const changed = revealed !== shown;
    if (changed) {
      shown = revealed;
      revealed?.dispatchEvent(new Event('tab-activate'));
    }
    bar.scrollLeft = scrollLeft;
    // A restored tab type can grow the strip after the active view is mounted.
    if (changed || focus || bar.scrollWidth !== scrollWidth) revealActiveTab();
    if (focus)
      (active
        ? document.getElementById(active.id + '-select')
        : (home.querySelector('button') ?? view.root.querySelector<HTMLElement>('#inspectorClose'))
      )?.focus({ preventScroll: true });
    else if (restoreFocusId) document.getElementById(restoreFocusId)?.focus({ preventScroll: true });
  }

  function activate(tab: Tab) {
    if (!scope) return;
    const panel = state(scope);
    if (panel.active !== tab) {
      panel.active = tab;
      persist(scope, panel);
    }
    render(true);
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
    render();
  }

  function selectScope(ownerId?: string) {
    if (scope === ownerId) return;
    for (const tab of current()?.tabs ?? []) unmount(tab);
    const open = !scope && emptyOpen;
    emptyOpen = false;
    scope = ownerId;
    if (scope) restorePanel(state(scope, open), scope);
    scopeChanges.dispatchEvent(new Event('change'));
    panelChanged(false);
    render();
  }

  function mount(tab: Tab, owner: string) {
    const controller = new AbortController();
    let node: HTMLElement;
    try {
      node = types.get(tab.type)!.create(resources.get(tab)!.data, owner, controller.signal);
    } catch (error) {
      controller.abort();
      node = document.createElement('p');
      node.textContent = error instanceof Error ? error.message : String(error);
    }
    node.id = tab.id;
    node.setAttribute('role', 'tabpanel');
    node.setAttribute('aria-labelledby', tab.id + '-select');
    node.classList.add('right-tab-content');
    view.body.append(node);
    resources.get(tab)!.view = { node, controller };
  }

  function unmount(tab: Tab) {
    const resource = resources.get(tab);
    if (!resource?.view) return;
    const { node, controller } = resource.view;
    resource.view = undefined;
    controller.abort();
    node.remove();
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
          if (scope === ownerId) render();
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
      render(true);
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

  view.toggle.onclick = () => setPanel(!panelOpen(), true);
  view.bar.addEventListener(
    'keydown',
    (event) => {
      if (!(event.target as HTMLElement).matches('[role=tab]')) return;
      const panel = current();
      if (!scope || !panel) return;
      const tabs = visible(panel);
      const index = [...view.bar.querySelectorAll('[role=tab]')].indexOf(event.target as Element);
      const target =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? tabs.length - 1
            : event.key === 'ArrowLeft'
              ? (index + tabs.length - 1) % tabs.length
              : event.key === 'ArrowRight'
                ? (index + 1) % tabs.length
                : undefined;
      if (target === undefined) return;
      event.preventDefault();
      activate(tabs[target]);
    },
    { signal },
  );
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
    create: (data) => (data as { node: HTMLElement }).node,
  });

  return Service.track({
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
        render();
      });
      const panel = current();
      if (scope && panel) restorePanel(panel, scope);
      render();
      return {
        open(tab: RightTab<T>) {
          if (!owner.signal.aborted) open(type, tab);
        },
      };
    },
    contribute(id: string, entry: RightPanelEntry) {
      Service.caller(this).effect(() => {
        entries.add(entry);
        render();
        return () => {
          entries.delete(entry);
          render();
        };
      }, 'Panel entry: ' + id);
    },
    onScopeChange(listener: () => void, signal: AbortSignal) {
      scopeChanges.addEventListener('change', listener, { signal });
      return () => scopeChanges.removeEventListener('change', listener);
    },
    inspect(title: string, node: HTMLElement, lifetime: AbortSignal) {
      if (!scope) return;
      const owner = Service.caller(this).fiber;
      const key = String(owner.uid);
      const signal = AbortSignal.any([owner.signal, lifetime]);
      if (signal.aborted) return;
      const panel = state(scope);
      const previous = panel.tabs.find((tab) => tab.type === inspector && tab.key === key);
      if (previous) remove(panel, previous);
      open(inspector, { owner: scope, key, data: { title, node }, signal });
    },
  });
}
