import css from './style.module.css';
import { useLayoutEffect, useRef } from 'react';
import { Button, Icon } from '@mini-harness/ui-primitives';
import type { PanelView } from './right-tabs.ts';
import type { PropsLocale, RenderSlot } from '@mini-harness/ui-slots/browser/api';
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
  renderSlot,
}: PanelProps & { renderSlot: RenderSlot }) {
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
    const bar = list.current!;
    observer.observe(bar);
    for (const tab of bar.children) observer.observe(tab);
    return () => observer.disconnect();
  }, [state.open, state.tabs]);
  useLayoutEffect(() => {
    reveal();
    if (seenFocus.current === state.focus) return;
    seenFocus.current = state.focus;
    const home = close.current
      ?.closest(`.${css['right-panel']!}`)
      ?.querySelector<HTMLButtonElement>(`.${css['right-start-menu']!} button`);
    (active.current ?? home ?? close.current)?.focus({ preventScroll: true });
  }, [state]);

  return (
    <header>
      <span className={css['right-start-title']!} hidden={Boolean(state.active)}>
        {t('start')}
      </span>
      <div
        ref={list}
        id="rightTabList"
        className={css['right-tab-list']!}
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
            <div className={css['right-tab']!} key={id}>
              <Button
                size="sm"
                ref={selected ? active : undefined}
                variant="ghost"
                id={id + '-select'}
                title={text(title)}
                aria-label={text(title)}
                className={css['tab-select']!}
                role="tab"
                aria-selected={selected}
                aria-controls={id}
                tabIndex={selected || (!state.active && index === 0) ? 0 : -1}
                onClick={() => select(id)}
              >
                {renderSlot(
                  'panel.tab.title',
                  { data, title: text(title) },
                  {
                    entryKey: type,
                    fallback: text(title),
                  },
                )}
              </Button>
              <Button
                size="sm"
                id={id + '-close'}
                className={css['tab-close']!}
                icon="close"
                label={t('closeTab', { title: text(title) })}
                onClick={() => closeTab(id)}
              />
            </div>
          );
        })}
      </div>
      <Button
        size="sm"
        id="inspectorHome"
        className={css['panel-action']!}
        icon="plus"
        label={t('panelHome')}
        hidden={!state.tabs.length}
        onClick={() => select()}
      />
      <Button
        size="sm"
        ref={close}
        id="inspectorClose"
        className={css['panel-action']!}
        icon="close"
        label={t('closePanel')}
        onClick={() => closePanel()}
      />
    </header>
  );
}

export function RightTabsBody({
  state,
  renderSlot,
  t,
  text,
}: Pick<PropsLocale<'layout'>, 't' | 'text'> & {
  state: PanelView;
  renderSlot: RenderSlot;
}) {
  return (
    <div id="inspectorContent" className={css['right-content']!}>
      <div className={css['right-start']!} hidden={Boolean(state.active)}>
        <div className={css['right-start-menu']!}>
          {state.scope &&
            state.entries.map(([id, entry]) => (
              <Button className={css['start-action']!} key={id} onClick={() => entry.open(state.scope!)}>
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
                className={css['right-tab-content']!}
                role="tabpanel"
                aria-labelledby={id + '-select'}
                hidden={state.active !== id}
              >
                {renderSlot(
                  'panel.tab',
                  { data, scope: state.scope!, active: state.open && state.active === id },
                  {
                    entryKey: type,
                    signal,
                    fallback: <p role="alert">{t('tabError')}</p>,
                  },
                )}
              </section>
            ),
        )}
    </div>
  );
}
