import { overflowActions, button, dialog } from '@mini-harness/ui-components';
import { fromMarkup, required, scopedElements } from '@mini-harness/ui-components';
import type { PageContribution } from './api.ts';
import { Service, type Context } from 'mini-harness/cordis';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { AppFrame } from './frame.tsx';
import { createLayout } from './layout.ts';
import { createRightTabs } from './right-tabs.ts';

/** App frame owns geometry and slot declarations, never feature navigation controls. */
const slots = {
  'sidebar.actions': 'sidebarExtensions',
  'sidebar.navigation': 'navigationSlot',
  'header.actions': 'headerActions',
  'header.context': 'headerContext',
  'app.body': 'bodySlot',
  'dialog.root': 'dialogSlot',
} as const;

const setup = (ctx: Context) => {
  ctx.miniSlots.declare('sidebar.primary');
  ctx.miniSlots.declare('sidebar.footer');
  const { layout, pages, header, tabs, dialogs, outlet } = createAppFrame(ctx);
  ctx.provide('miniLayout', layout);
  ctx.provide('miniPages', Service.track(pages));
  ctx.provide('miniHeader', header);
  ctx.provide('miniTabs', tabs);
  ctx.provide('miniDialogs', Service.track(dialogs));
  for (const name of Object.keys(slots) as Array<keyof typeof slots>)
    ctx.miniSlots.define(name, outlet(name), name === 'app.body' ? 'single' : 'list');
};
export default {
  inject: ['miniSlots'],
  provide: ['miniLayout', 'miniPages', 'miniHeader', 'miniTabs', 'miniDialogs'],
  apply: setup,
};

function createAppFrame(ctx: Context) {
  const slotRegistry = ctx.miniSlots;
  const signal = ctx.fiber.signal;
  const root = document.createElement('div');
  root.id = 'app';
  root.className = 'app';
  document.body.append(root);
  const reactRoot = createRoot(root);
  signal.addEventListener(
    'abort',
    () => {
      reactRoot.unmount();
      root.remove();
    },
    { once: true },
  );
  flushSync(() => reactRoot.render(createElement(AppFrame, { registry: slotRegistry })));
  const { element } = scopedElements(root);
  const meta = element('headerMeta');
  const context = element('headerContext');
  const placeHeader = overflowActions(
    element('headerActions'),
    'More conversation controls',
    signal,
    meta,
    () =>
      meta.clientWidth -
      (context.querySelector(':scope > :not([hidden])')
        ? Math.min(64, meta.clientWidth * 0.3) + (parseFloat(getComputedStyle(meta).gap) || 0)
        : 0),
  );
  const tabs = createRightTabs(
    {
      root: element('inspector'),
      bar: element('rightTabList'),
      start: element<'button'>('inspectorHome'),
      body: element('inspectorContent'),
      toggle: element<'button'>('inspectorOpen'),
    },
    (focus) => layout.panelChanged(focus),
    ctx,
  );
  const layout = createLayout(
    {
      root,
      sidebar: element('sidebar'),
      sidebarButton: element('sidebarOpen'),
      sidebarClose: element('sidebarClose'),
      sidebarResize: element('sidebarResize'),
      main: element('main'),
      overlay: element('overlay'),
      panel: element('inspector'),
      panelButton: element('inspectorOpen'),
      panelClose: element('inspectorClose'),
      panelResize: element('panelResize'),
    },
    signal,
    tabs,
  );

  const pageViews = new Map<string, { view: HTMLElement; trigger?: HTMLButtonElement }>();
  let selectedPage: string | undefined;
  function selectPage(id?: string) {
    if (id && !pageViews.has(id)) throw new Error('Unknown page: ' + id);
    selectedPage = id;
    element('bodySlot').hidden = Boolean(id);
    element('titleBlock').hidden = Boolean(id);
    element('mainSlot').hidden = !id;
    for (const [key, { view, trigger }] of pageViews) {
      view.hidden = key !== id;
      if (key === id) trigger?.setAttribute('aria-current', 'page');
      else trigger?.removeAttribute('aria-current');
    }
    if (id) {
      tabs.setPanel(false);
      layout.closeDrawer(false);
      pageViews.get(id)?.view.focus();
    }
  }
  function registerPage(id: string, node: HTMLElement, trigger?: HTMLButtonElement) {
    if (pageViews.has(id)) throw new Error('Duplicate page: ' + id);
    pageViews.set(id, { view: node, trigger });
    element('mainSlot').append(node);
    node.hidden = true;
    return () => {
      if (selectedPage === id) selectPage();
      pageViews.delete(id);
      node.remove();
    };
  }
  const pages = {
    open: selectPage,
    register(id: string, node: HTMLElement, trigger?: HTMLButtonElement) {
      return Service.caller(this).effect(() => registerPage(id, node, trigger));
    },
    contribute(id: string, { title, content, order }: PageContribution) {
      const caller = Service.caller(this);
      const lifetime = caller.fiber.signal;
      const entry = button(title, 'quiet');
      entry.classList.add('ui-nav-action', 'ui-truncate');
      entry.title = title;
      entry.addEventListener('click', () => selectPage(id), { signal: lifetime });
      const frame = fromMarkup(
        '<section class="plugin-page ui-content-width" tabindex="-1"><header><h1></h1></header><div class="plugin-page-body"></div></section>',
      );
      required(frame.querySelector('h1')).textContent = title;
      required(frame.querySelector('.plugin-page-body')).append(content);
      return caller.effect(function* () {
        yield registerPage(id, frame, entry);
        yield slotRegistry.register('sidebar.actions', entry, { order });
      });
    },
  };
  const dialogs = {
    create(title: string, content: HTMLElement) {
      const node = dialog(title, content);
      const dispose = Service.caller(this).effect(function* () {
        yield slotRegistry.register('dialog.root', node);
        yield () => node.close();
      });
      return { node, dispose };
    },
  };
  const header = {
    setTitle: (title: string) => {
      element('viewTitle').textContent = title;
    },
  };
  const ui = {
    closeDrawer: layout.closeDrawer,
  };
  return {
    layout: ui,
    header,
    pages,
    tabs,
    dialogs,
    outlet: (name: keyof typeof slots) => (name === 'header.actions' ? placeHeader : element(slots[name])),
  };
}
