import { ViewBoundary } from '@mini-harness/ui-slots/browser/slot';
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { Button, Icon, IconButton } from '@mini-harness/ui-components';
import type { createRightTabs, TabView } from './right-tabs.ts';

type Tabs = ReturnType<typeof createRightTabs>;

export function RightTabsHeader({ tabs }: { tabs: Tabs }) {
  const state = useSyncExternalStore(tabs.subscribe, tabs.getSnapshot);
  const list = useRef<HTMLDivElement>(null);
  const seenFocus = useRef(state.focus);
  const active = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  function reveal() {
    const current = active.current;
    const bar = list.current;
    if (!current || !bar?.clientWidth || !tabs.panelOpen()) return;
    const bounds = bar.getBoundingClientRect();
    const item = current.parentElement!.getBoundingClientRect();
    if (item.left < bounds.left) bar.scrollLeft += Math.floor(item.left - bounds.left);
    else if (item.right > bounds.right) bar.scrollLeft += Math.ceil(item.right - bounds.right);
  }

  useLayoutEffect(() => {
    const observer = new ResizeObserver(reveal);
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, [tabs]);
  useLayoutEffect(() => {
    reveal();
    if (seenFocus.current === state.focus) return;
    seenFocus.current = state.focus;
    const home = close.current
      ?.closest('.right-panel')
      ?.querySelector<HTMLButtonElement>('.right-start-menu button');
    (active.current ?? home ?? close.current)?.focus({ preventScroll: true });
  }, [state]);

  return (
    <header>
      <span className="right-start-title" hidden={Boolean(state.active)}>
        Start
      </span>
      <div
        ref={list}
        id="rightTabList"
        className="right-tab-list"
        role="tablist"
        aria-label="Workspace tabs"
        onKeyDown={(event) => {
          if (!(event.target instanceof HTMLButtonElement) || event.target.role !== 'tab') return;
          const index = state.tabs.findIndex(
            ({ id }) => event.target === list.current?.querySelector('#' + id + '-select'),
          );
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? state.tabs.length - 1
                : event.key === 'ArrowLeft'
                  ? (index + state.tabs.length - 1) % state.tabs.length
                  : event.key === 'ArrowRight'
                    ? (index + 1) % state.tabs.length
                    : undefined;
          if (next === undefined) return;
          event.preventDefault();
          tabs.select(state.tabs[next]?.id);
        }}
      >
        {state.tabs.map(({ id, title }, index) => {
          const selected = id === state.active;
          return (
            <div className="right-tab" key={id}>
              <Button
                ref={selected ? active : undefined}
                variant="quiet"
                id={id + '-select'}
                title={title}
                role="tab"
                aria-selected={selected}
                aria-controls={id}
                tabIndex={selected || (!state.active && index === 0) ? 0 : -1}
                onClick={() => tabs.select(id)}
              >
                {title}
              </Button>
              <IconButton
                id={id + '-close'}
                name="close"
                label={'Close tab ' + title}
                onClick={() => tabs.close(id)}
              />
            </div>
          );
        })}
      </div>
      <IconButton
        id="inspectorHome"
        name="plus"
        label="Workspace panel home"
        hidden={!state.tabs.length}
        onClick={() => tabs.select()}
      />
      <IconButton
        ref={close}
        id="inspectorClose"
        name="close"
        label="Close workspace panel"
        onClick={() => tabs.setPanel(false, true)}
      />
    </header>
  );
}

function TabContent({
  id,
  view: { View, props },
  shown,
  active,
}: {
  id: string;
  view: TabView;
  shown: boolean;
  active: boolean;
}) {
  return (
    <section
      id={id}
      className="right-tab-content"
      role="tabpanel"
      aria-labelledby={id + '-select'}
      hidden={!active}
    >
      <ViewBoundary fallback={<p role="alert">Could not display this tab.</p>}>
        <View {...props} active={shown} />
      </ViewBoundary>
    </section>
  );
}

export function RightTabsBody({ tabs }: { tabs: Tabs }) {
  const state = useSyncExternalStore(tabs.subscribe, tabs.getSnapshot);
  return (
    <div id="inspectorContent" className="right-content">
      <div className="right-start" hidden={Boolean(state.active)}>
        <div className="right-start-menu">
          {state.scope &&
            state.entries.map(([id, entry]) => (
              <Button key={id} onClick={() => entry.open(state.scope!)}>
                <Icon name={entry.icon} />
                <span>
                  <strong>{entry.title}</strong>
                  <small>{entry.description}</small>
                </span>
              </Button>
            ))}
        </div>
      </div>
      {state.tabs.map(
        ({ id, view }) =>
          view && (
            <TabContent
              key={id}
              id={id}
              view={view}
              active={state.active === id}
              shown={state.open && state.active === id}
            />
          ),
      )}
    </div>
  );
}
