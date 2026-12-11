import { trapTab } from '@mini-harness/ui-components';
import type { KeyboardEvent as ReactKeyEvent, PointerEvent as ReactPointerEvent } from 'react';
import { createNotifier } from '@mini-harness/ui-runtime/observable';

const sidebarStateKey = 'mini-harness-sidebar';
const sidebarWidthKey = 'mini-harness-sidebar-width';
const panelWidthKey = 'mini-harness-panel-width';
const sidebarMin = 280;
const sidebarMax = 380;
const panelMin = 260;
const collapsedWidth = 56;
const mainMin = 520;

function clamp(value: number, min: number, max: number) {
  return Math.round(Math.max(min, Math.min(value, max)));
}

export function createLayout(
  tabs: { panelOpen(): boolean; setPanel(open: boolean, focus?: boolean): void },
  signal: AbortSignal,
  report: (error: unknown) => void,
) {
  const narrow = matchMedia('(max-width: 860px)');
  const viewport = window.visualViewport;
  let sidebarWidth = Number(localStorage.getItem(sidebarWidthKey)) || 340;
  let panelWidth = Number(localStorage.getItem(panelWidthKey)) || 380;
  let desktopSidebar = localStorage.getItem(sidebarStateKey) !== 'collapsed';
  let drawer = false;
  let drag: { side: 'sidebar' | 'panel'; id: number; start: number; width: number } | undefined;
  let panelTrigger: HTMLElement | undefined;
  let requestedFocus: HTMLElement | string | undefined;
  const { subscribe, notify } = createNotifier(signal, report);

  function derive() {
    const mobile = narrow.matches;
    const left = clamp(sidebarWidth, sidebarMin, sidebarMax);
    const space = innerWidth - (desktopSidebar ? left : collapsedWidth) - mainMin;
    const rightMax = Math.round(Math.max(panelMin, Math.min(innerWidth * 0.48, space)));
    const floating = mobile || space < panelMin;
    const panelOpen = tabs.panelOpen();
    let modal: 'inspector' | 'sidebar' | undefined;
    if (floating && panelOpen) modal = 'inspector';
    else if (mobile && drawer) modal = 'sidebar';
    return {
      mobile,
      drawer,
      desktopSidebar,
      left,
      leftMin: sidebarMin,
      leftMax: sidebarMax,
      rightMin: panelMin,
      rightMax,
      floating,
      panelOpen,
      leftWidth: desktopSidebar ? left : collapsedWidth,
      right: clamp(panelWidth, panelMin, rightMax),
      modal,
      height: viewport?.height ?? innerHeight,
      resizing: drag !== undefined,
    };
  }
  let snapshot = derive();
  function publish() {
    const next = derive();
    if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
    snapshot = next;
    notify();
  }

  function closeDrawer(restore = true) {
    if (!drawer) return;
    drawer = false;
    if (restore) requestedFocus = 'sidebarOpen';
    publish();
  }

  function panelChanged(focus: boolean) {
    const open = tabs.panelOpen();
    if (open === snapshot.panelOpen) return;
    const origin = document.activeElement;
    if (open) {
      panelTrigger =
        origin instanceof HTMLElement && origin.tabIndex >= 0 && !origin.closest('#inspector, #sidebar')
          ? origin
          : undefined;
      drawer = false;
      if (focus) requestedFocus = 'inspectorClose';
    } else if (focus || origin?.closest('#inspector')) {
      requestedFocus = panelTrigger ?? 'inspectorOpen';
    }
    publish();
  }

  function toggleSidebar() {
    if (narrow.matches) {
      if (drawer) return closeDrawer();
      tabs.setPanel(false);
      drawer = true;
      requestedFocus = 'sidebarClose';
    } else {
      desktopSidebar = !desktopSidebar;
      localStorage.setItem(sidebarStateKey, desktopSidebar ? 'open' : 'collapsed');
    }
    publish();
  }

  function dismiss() {
    if (tabs.panelOpen()) tabs.setPanel(false, true);
    else closeDrawer();
  }

  function visible(element: HTMLElement | undefined | null): element is HTMLElement {
    return (
      !!element?.isConnected && !element.closest('[hidden], [inert]') && element.getClientRects().length > 0
    );
  }
  function control(root: HTMLElement, target: string) {
    let selector = '#' + target;
    if (target === 'sidebarOpen') selector = '[data-layout-control="sidebar"]';
    else if (target === 'inspectorOpen') selector = '[data-layout-control="panel"]';
    return [...root.querySelectorAll<HTMLElement>(selector)].find(visible);
  }
  function reconcile(root: HTMLElement) {
    const sidebarEmpty = root.querySelector('.sidebar-content')?.matches(':empty');
    const panelEmpty = root.querySelector('.rightbar-content')?.matches(':empty');
    if (sidebarEmpty && snapshot.modal === 'sidebar') {
      closeDrawer();
      return true;
    }
    if (panelEmpty && snapshot.modal === 'inspector') {
      tabs.setPanel(false, true);
      return true;
    }
    const active = document.activeElement;
    if (sidebarEmpty && active?.closest('#sidebar')) control(root, 'sidebarOpen')?.focus();
    if (panelEmpty && active?.closest('#inspector')) control(root, 'inspectorOpen')?.focus();
    return false;
  }
  function observe(root: HTMLElement) {
    const observer = new MutationObserver(() => reconcile(root));
    for (const content of root.querySelectorAll('.sidebar-content, .rightbar-content'))
      observer.observe(content, { childList: true, subtree: true });
    return () => observer.disconnect();
  }

  function focus(root: HTMLElement) {
    if (reconcile(root)) return;
    const panel = root.querySelector<HTMLElement>('#inspector')!;
    const close = root.querySelector<HTMLElement>('#inspectorClose') ?? panel;
    const active = document.activeElement;
    const target = requestedFocus;
    requestedFocus = undefined;
    if (snapshot.modal === 'inspector' && (!panel.contains(active) || active?.id === 'panelResize')) {
      close.focus();
    } else if (target === 'inspectorClose' && panel.contains(active)) {
      // A newly opened tab may already have taken focus.
    } else if (target instanceof HTMLElement) {
      (visible(target)
        ? target
        : (control(root, 'inspectorOpen') ?? root.querySelector<HTMLElement>('main'))
      )?.focus();
    } else if (target) {
      const button = control(root, target);
      const region = root.querySelector<HTMLElement>(
        target.startsWith('sidebar') ? '#sidebar' : '#inspector',
      );
      (button ?? (visible(region) ? region : root.querySelector<HTMLElement>('main')))?.focus();
    }
  }

  function keydown(event: KeyboardEvent, root: HTMLElement) {
    if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape' && (tabs.panelOpen() || drawer)) {
      if (document.querySelector(':popover-open')) return;
      event.preventDefault();
      dismiss();
    }
    if (event.key !== 'Tab' || !snapshot.modal) return;
    const container = root.querySelector<HTMLElement>('#' + snapshot.modal)!;
    trapTab(event, container);
  }

  function handle(side: 'sidebar' | 'panel') {
    const left = side === 'sidebar';
    const size = () => (left ? snapshot.left : snapshot.right);
    const min = left ? sidebarMin : panelMin;
    const max = () => (left ? sidebarMax : snapshot.rightMax);
    const direction = left ? 1 : -1;
    function setWidth(value: number) {
      const width = clamp(value, min, max());
      if (left) sidebarWidth = width;
      else panelWidth = width;
      publish();
    }
    const save = () =>
      localStorage.setItem(left ? sidebarWidthKey : panelWidthKey, String(left ? sidebarWidth : panelWidth));
    return {
      onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
        if (event.button !== 0 || drag) return;
        event.preventDefault();
        event.currentTarget.focus();
        drag = { side, id: event.pointerId, start: event.clientX, width: size() };
        event.currentTarget.setPointerCapture(event.pointerId);
        publish();
      },
      onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
        if (drag?.side !== side || drag.id !== event.pointerId) return;
        setWidth(drag.width + direction * (event.clientX - drag.start));
      },
      onLostPointerCapture(event: ReactPointerEvent<HTMLDivElement>) {
        if (drag?.side !== side || drag.id !== event.pointerId) return;
        drag = undefined;
        save();
        publish();
      },
      onKeyDown(event: ReactKeyEvent<HTMLDivElement>) {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        setWidth(size() + direction * (event.key === 'ArrowRight' ? 20 : -20));
        save();
      },
    };
  }

  function resize() {
    if (snapshot.mobile !== narrow.matches && drawer) {
      drawer = false;
      requestedFocus = 'sidebarOpen';
    }
    publish();
  }
  viewport?.addEventListener('resize', resize, { signal });
  window.addEventListener('resize', resize, { signal });
  return {
    getSnapshot: () => snapshot,
    subscribe,
    closeDrawer,
    panelChanged,
    toggleSidebar,
    dismiss,
    focus,
    observe,
    keydown,
    handle,
  };
}
