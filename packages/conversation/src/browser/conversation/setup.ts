import type { Context } from 'mini-harness/cordis';
import { createConversationController } from './controller.ts';
import { mountConversationLayout } from './view.ts';

const setup = (ctx: Context) => {
  const signal = ctx.fiber.signal;
  const {
    miniSelection: state,
    miniSessions: sessions,
    miniWorkspaces: workspaces,
    miniLayout: layout,
    miniPages: pages,
  } = ctx;
  const { controller: conversation, projection, feedback, report } = createConversationController(ctx);
  ctx.provide('miniConversation', conversation);
  ctx.provide('miniRunProjection', projection);
  mountConversationLayout(ctx, projection, feedback);
  function clearDraft() {
    conversation.clear();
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
      void conversation.activate(event.detail).then((activated) => {
        if (activated) layout.closeDrawer();
      });
    },
    { signal },
  );
  state.addEventListener('clear', () => conversation.clear(), { signal });
  state.addEventListener('draft', () => clearDraft(), { signal });
  state.addEventListener(
    'error',
    (event: Event) => {
      if (event instanceof CustomEvent && (typeof event.detail === 'string' || event.detail instanceof Error))
        report(event.detail);
    },
    { signal },
  );
  const initial = state.initialConversation(sessions.get(), workspaces.get());
  if (initial) void conversation.activate(initial.id, false);
  else conversation.clear();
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
