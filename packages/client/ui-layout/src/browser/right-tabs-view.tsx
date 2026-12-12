import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useLayoutEffect, useRef } from 'react';
import { Button, Icon, IconButton } from '@mini-harness/ui-components';
import type { PanelView } from './right-tabs.ts';
import type { PropsLocale, SlotOutlet, SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import type { RightTabViewProps, RightTabTitleProps } from './api.ts';
type PanelProps = Pick<PropsLocale<'layout'>, 't' | 'text'> & {
  state: PanelView;
  select(id?: string): void;
  closeTab(id: string): void;
  closePanel(): void;
};

export function RightTabsHeader({
  state,
  select,
  closeTab,
  closePanel,
  t,
  text,
  outlet,
}: PanelProps & { outlet: SlotOutlet<SlotViewProps & RightTabTitleProps<unknown>> }) {
  const list = useRef<HTMLDivElement>(null);
  const seenFocus = useRef(state.focus);
  const active = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  function reveal() {
    const current = active.current;
    const bar = list.current;
    if (!current || !bar?.clientWidth || !state.open) return;
    const bounds = bar.getBoundingClientRect();
    const item = current.parentElement!.getBoundingClientRect();
    if (item.left < bounds.left) bar.scrollLeft += Math.floor(item.left - bounds.left);
    else if (item.right > bounds.right) bar.scrollLeft += Math.ceil(item.right - bounds.right);
  }

  useLayoutEffect(() => {
    const observer = new ResizeObserver(reveal);
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, [state.open]);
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
        {t('start')}
      </span>
      <div
        ref={list}
        id="rightTabList"
        className="right-tab-list"
        role="tablist"
        aria-label={t('workspaceTabs')}
        onKeyDown={(event) => {
          if (!(event.target instanceof HTMLButtonElement) || event.target.role !== 'tab') return;
          const target = event.target;
          const index = state.tabs.findIndex(({ id }) => target.id === id + '-select');
          let next: number;
          switch (event.key) {
            case 'Home':
              next = 0;
              break;
            case 'End':
              next = state.tabs.length - 1;
              break;
            case 'ArrowLeft':
              next = (index + state.tabs.length - 1) % state.tabs.length;
              break;
            case 'ArrowRight':
              next = (index + 1) % state.tabs.length;
              break;
            default:
              return;
          }
          event.preventDefault();
          select(state.tabs[next]?.id);
        }}
      >
        {state.tabs.map(({ id, title, type, data }, index) => {
          const selected = id === state.active;
          return (
            <div className="right-tab" key={id}>
              <Button
                ref={selected ? active : undefined}
                variant="quiet"
                id={id + '-select'}
                title={text(title)}
                aria-label={text(title)}
                role="tab"
                aria-selected={selected}
                aria-controls={id}
                tabIndex={selected || (!state.active && index === 0) ? 0 : -1}
                onClick={() => select(id)}
              >
                <Slot
                  outlet={outlet}
                  entryKey={type}
                  owner={{ data, title: text(title) }}
                  fallback={text(title)}
                  place={(items) => (items.length ? items : text(title))}
                />
              </Button>
              <IconButton
                id={id + '-close'}
                name="close"
                label={t('closeTab', { title: text(title) })}
                onClick={() => closeTab(id)}
              />
            </div>
          );
        })}
      </div>
      <IconButton
        id="inspectorHome"
        name="plus"
        label={t('panelHome')}
        hidden={!state.tabs.length}
        onClick={() => select()}
      />
      <IconButton
        ref={close}
        id="inspectorClose"
        name="close"
        label={t('closePanel')}
        onClick={() => closePanel()}
      />
    </header>
  );
}

export function RightTabsBody({
  state,
  outlet,
  t,
  text,
}: Pick<PropsLocale<'layout'>, 't' | 'text'> & {
  state: PanelView;
  outlet: SlotOutlet<SlotViewProps & Omit<RightTabViewProps<unknown>, 'signal'>>;
}) {
  return (
    <div id="inspectorContent" className="right-content">
      <div className="right-start" hidden={Boolean(state.active)}>
        <div className="right-start-menu">
          {state.scope &&
            state.entries.map(([id, entry]) => (
              <Button key={id} onClick={() => entry.open(state.scope!)}>
                <Icon name={entry.icon} />
                <span>
                  <strong>{text(entry.title)}</strong>
                  <small>{text(entry.description)}</small>
                </span>
              </Button>
            ))}
        </div>
      </div>
      {state.scope &&
        state.tabs.map(
          ({ id, type, data, signal }) =>
            signal && (
              <section
                key={id}
                id={id}
                className="right-tab-content"
                role="tabpanel"
                aria-labelledby={id + '-select'}
                hidden={state.active !== id}
              >
                <Slot
                  outlet={outlet}
                  entryKey={type}
                  signal={signal}
                  owner={{ data, scope: state.scope!, active: state.open && state.active === id }}
                  fallback={<p role="alert">{t('tabError')}</p>}
                />
              </section>
            ),
        )}
    </div>
  );
}
