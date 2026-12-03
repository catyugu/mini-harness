import type { Context } from 'mini-harness/cordis';
import { createRunProjection } from './run-projection.ts';
import { mountConversationLayout } from './view.ts';

const setup = (ctx: Context) => {
  const signal = ctx.fiber.signal;
  const {
    miniSelection: state,
    harnessBrowser: browser,
    miniSessions: sessions,
    miniWorkspaces: workspaces,
    miniLayout: layout,
    miniPages: pages,
  } = ctx;
  const projection = createRunProjection(ctx);
  async function activate(id: string, revealWorkspace = true) {
    const session = browser.session(id);
    if (!session) {
      browser.report(new Error('Conversation not found'));
      return false;
    }
    projection.reset('loading');
    state.selectConversation(id, session.workspaceId, revealWorkspace);
    return projection.refresh();
  }
  function clear() {
    state.clearConversation();
    projection.reset('idle');
  }
  ctx.provide('miniConversation', { activate });
  ctx.provide('miniRunProjection', projection);
  mountConversationLayout(ctx, projection);
  function clearDraft() {
    clear();
    layout.closeDrawer();
    state.dispatchEvent(new Event('focus-composer'));
  }
  ctx.effect(() =>
    ctx.miniSlots.register(
      'sidebar.primary',
      (signal) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ui-button ui-nav-action';
        button.setAttribute('aria-label', 'New conversation');
        button.innerHTML =
          '<span data-icon="plus"></span><span class="ui-nav-label ui-truncate">New conversation</span>';
        button.addEventListener(
          'click',
          () => {
            pages.open();
            clearDraft();
          },
          { signal },
        );
        return button;
      },
      { key: 'new-conversation', order: -1 },
    ),
  );
  state.addEventListener(
    'open',
    (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return;
      pages.open();
      void activate(event.detail).then((activated) => {
        if (activated) layout.closeDrawer();
      });
    },
    { signal },
  );
  state.addEventListener('clear', clear, { signal });
  state.addEventListener('draft', () => clearDraft(), { signal });
  const initial = state.initialConversation(sessions.get(), workspaces.get());
  if (initial) void activate(initial.id, false);
  else clear();
};

export default {
  inject: [
    'miniSelection',
    'harnessBrowser',
    'miniSessions',
    'miniWorkspaces',
    'miniLayout',
    'miniPages',
    'miniHeader',
    'miniProjections',
    'miniSlots',
  ],
  provide: ['miniConversation', 'miniRunProjection'],
  apply: setup,
};

declare module 'mini-harness/cordis' {
  interface Context {
    miniConversation: { activate(id: string, revealWorkspace?: boolean): Promise<boolean> };
  }
}
