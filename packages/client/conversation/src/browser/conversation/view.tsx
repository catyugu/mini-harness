import type { Context } from 'mini-harness/cordis';
import { useEffect, useId, useState } from 'react';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { isRunning } from '@mini-harness/conversation/stream';
import type {
  FactoryViewProps,
  SlotProps,
  SlotViewProps,
  PropsLocale,
} from '@mini-harness/ui-slots/browser/api';
import { Button, IconButton, usePopover } from '@mini-harness/ui-components';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { SessionState } from '../session-data/api.ts';
import type {
  ConversationFocus,
  ConversationNavigation,
  ConversationViewRequest,
  WidthControls,
} from '../conversation-api.ts';
import { composerIdentity } from './composer-model.ts';
import { hasContent } from './timeline.ts';
import { RunSummary } from './run-summary.tsx';
import { QueueView } from './queue-view.tsx';

export const emptySession: Observable<SessionState | undefined> = {
  getSnapshot: () => undefined,
  subscribe: () => () => {},
};
const menuPlacement = { align: 'end' } as const;

function ViewNavigation({
  navigation,
  signal,
  t,
}: { navigation: ConversationNavigation } & SlotViewProps<'session'> & PropsLocale<'conversation'>) {
  const menu = usePopover(signal, menuPlacement);
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="conversation-view-navigation">
      <div className="conversation-view-tabs" role="tablist" aria-label={t('conversationViews')}>
        {navigation.entries
          .filter((entry) => entry.pinned)
          .map((entry) => (
            <Button
              key={entry.id}
              variant="quiet"
              role="tab"
              aria-selected={entry.active}
              onClick={() => navigation.openView(entry.id)}
            >
              {entry.label}
            </Button>
          ))}
      </div>
      <IconButton
        ref={menu.trigger}
        name="ellipsis"
        label={t('conversationViews')}
        aria-haspopup="menu"
        popoverTarget={id}
        aria-controls={id}
      />
      <div
        ref={menu.panel}
        id={id}
        className="ui-popover conversation-view-menu"
        popover="auto"
        onToggle={(event) => setOpen(event.currentTarget.matches(':popover-open'))}
      >
        {open && (
          <Slot
            name="conversation.session.header.views.actions"
            owner={{
              entries: navigation.entries,
              onOpen: navigation.openView,
              onPinnedChange: navigation.setPinned,
              onDismiss: menu.hide,
            }}
          />
        )}
      </div>
    </div>
  );
}

export function mountConversationLayout(ctx: Context) {
  const { miniSlots: slots, miniSessions: sessions } = ctx;
  let runtimeError: unknown;
  const changes = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const setRuntimeError = (value?: unknown) => {
    runtimeError = value;
    changes.notify();
  };
  ctx.on('browser/error', setRuntimeError);
  ctx.on('selection/changed', () => setRuntimeError());
  const failures = { getSnapshot: () => runtimeError, subscribe: changes.subscribe };
  const views = slots.outlet('conversation.view');
  let unpinned: ReadonlySet<string> = new Set();
  const pinChanges = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const pins = { getSnapshot: () => unpinned, subscribe: pinChanges.subscribe };
  function setPinned(id: string, pinned: boolean) {
    if (id === 'chat' || !views.getSnapshot().some((entry) => entry.identity === id)) return;
    const next = new Set(unpinned);
    if (pinned) next.delete(id);
    else next.add(id);
    unpinned = next;
    pinChanges.notify();
  }

  slots.register(
    'main',
    slots.bind(
      (_owner: Observable<SlotViewProps<'root'>>) => ({
        hooks: { selection: ctx.miniSelection },
        selectWorkspace: (id: string) => ctx.miniSelection.selectWorkspace(id),
      }),
      'conversation',
    )(function MainConversation({ useSelection, selectWorkspace }) {
      const selected = useSelection((value) => value);
      return (
        <Slot
          name="main.conversation"
          scope={selected.sessionId ? { kind: 'session', sessionId: selected.sessionId } : { kind: 'root' }}
          owner={{ workspaceId: selected.workspaceId, onWorkspaceSelected: selectWorkspace }}
        />
      );
    }),
    {
      key: 'conversation',
      metadata: { primary: true },
      children: { 'main.conversation': { kind: 'single', scope: 'session-maybe' } },
    },
  );

  function Views({ workspaceId, navigation }: SlotProps<'conversation.session'>) {
    return <Slot name="conversation.session" owner={{ workspaceId, navigation }} />;
  }
  const Width = slots.bind(
    (_owner: Observable<WidthControls & SlotViewProps<'root'>>) => ({}),
    'conversation',
  )(function Width({ wide, setWide, t }) {
    return (
      <IconButton
        name={{ path: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4' }}
        label={t(wide ? 'narrowView' : 'wideView')}
        aria-pressed={wide}
        onClick={() => setWide(!wide)}
      />
    );
  });
  const BoundConversation = slots.bind(
    (owner: Observable<FactoryViewProps<'conversation.content'>>, signal) => {
      const { scope, workspaceId } = owner.getSnapshot();
      const session = scope.kind === 'session' ? sessions.acquire(scope.sessionId, signal) : undefined;
      const model = ctx.miniComposer.forScope(scope, signal, workspaceId);
      return {
        hooks: { session: session ?? emptySession, composer: model, failures, views, pins },
        setPinned,
        async selectWorkspace(id: string) {
          if (signal.aborted) return;
          const handler = owner.getSnapshot().onWorkspaceSelected;
          try {
            await handler?.(id);
          } catch (error) {
            if (!signal.aborted) ctx.emit('conversation/feedback', error, { scope, workspaceId });
          }
        },
        cancel: (id?: string) => {
          void session?.cancelQueue(id).catch((error) => {
            if (!signal.aborted) ctx.emit('conversation/feedback', error, { scope, workspaceId });
          });
        },
      };
    },
    'conversation',
  )(function Conversation({
    scope,
    workspaceId,
    view,
    onViewSelected,
    hideChrome,
    disabled,
    blocked,
    onRequestWorkspace,
    onWorkspaceSelected,
    components,
    useSession,
    useComposer,
    useFailures,
    useViews,
    usePins,
    setPinned,
    selectWorkspace,
    cancel,
    t,
    text,
    formatError,
  }) {
    const state = useSession((value) => value);
    const draft = useComposer((value) => value);
    const failure = useFailures((value) => value);
    const entries = useViews((value) => value);
    const unpinned = usePins((value) => value);
    const [selected, setSelected] = useState('chat');
    const [request, setRequest] = useState<ConversationViewRequest | null>(null);
    const [wide, setWide] = useState(false);
    const requested = view ?? selected;
    const active =
      entries.find((entry) => entry.identity === requested) ??
      entries.find((entry) => entry.identity === 'chat') ??
      entries[0];
    const requestEntry = request && entries.find((entry) => entry.identity === request.view);
    useEffect(() => {
      if (!request || !requestEntry) return;
      const cancelRequest = () => setRequest((current) => (current === request ? null : current));
      if (requestEntry.signal.aborted) {
        cancelRequest();
        return;
      }
      requestEntry.signal.addEventListener('abort', cancelRequest, { once: true });
      return () => requestEntry.signal.removeEventListener('abort', cancelRequest);
    }, [request, requestEntry]);
    function openView(id: string, focus?: ConversationFocus) {
      const entry = entries.find((value) => value.identity === id);
      if (!entry || (focus && !entry.metadata.accepts?.includes(focus.kind))) return;
      if (view === undefined) setSelected(id);
      onViewSelected?.(id);
      setRequest(focus ? { view: id, focus } : null);
    }
    const navigation: ConversationNavigation = {
      workspaceId,
      selected: active?.identity,
      entries: entries.map((entry) => ({
        id: entry.identity,
        label: text(entry.metadata.title),
        pinned: !unpinned.has(entry.identity),
        active: entry === active,
      })),
      openView,
      setPinned,
      viewRequest: request?.view === active?.identity ? request : null,
      completeViewRequest: () => setRequest((current) => (current === request ? null : current)),
    };
    const message = draft.feedback ?? failure;
    const summary = state?.data?.summary;
    const welcome =
      !(state?.connection === 'loading' || draft.awaitingAcceptance) &&
      !isRunning(state?.data?.run) &&
      !state?.data?.timeline.some(hasContent) &&
      (active === undefined || active.identity === 'chat');
    return (
      <div className={wide ? 'conversation conversation-wide' : 'conversation'}>
        <div className="conversation-heading">
          <Slot
            name="conversation.header"
            owner={{ workspaceId, navigation, ...(hideChrome === undefined ? {} : { hideChrome }) }}
          />
          <div className="conversation-width-controls">
            <components.widthControls wide={wide} setWide={setWide} />
          </div>
        </div>
        <Slot name="conversation.hero.frame" owner={{ hero: welcome && !hideChrome }}>
          <div className="conversation-body" data-hero={welcome}>
            {welcome && (
              <section className="welcome">
                <Slot name="conversation.hero.brand.mark" />
                <h1>{t('welcome')}</h1>
                <Slot
                  name="conversation.hero.workspace"
                  owner={{
                    workspaceId,
                    onWorkspaceSelected: onWorkspaceSelected ? selectWorkspace : undefined,
                  }}
                />
                <Slot name="conversation.hero.agentPreset" owner={{ workspaceId }} />
                {scope.kind === 'session' && (
                  <Slot name="conversation.hero.options" scope={scope} owner={{ workspaceId }} />
                )}
              </section>
            )}
            {scope.kind === 'session' && (
              <div className="conversation-history" data-empty={welcome}>
                <components.views workspaceId={workspaceId} navigation={navigation} scope={scope} />
              </div>
            )}
            <RunSummary t={t} state={state} waitingForUser={summary?.waitingForUser ?? false} />
            <div className="composer-wrap ui-content-width">
              <QueueView queue={state?.data?.queue ?? []} cancel={cancel} t={t} />
              <div className="run-error status error" role="status">
                {state?.error === undefined ? '' : formatError(state.error)}
              </div>
              <div className="status error" role="status">
                {summary?.logError}
              </div>
              <div
                className={message === undefined || typeof message === 'string' ? 'status' : 'status error'}
                role="status"
              >
                {message === undefined ? '' : formatError(message)}
              </div>
              <div className="status error" role="status">
                {draft.attachmentError === undefined ? '' : formatError(draft.attachmentError)}
              </div>
              <div className="status error" role="status">
                {draft.submissionError === undefined ? '' : formatError(draft.submissionError)}
              </div>
              <Slot
                name="conversation.composer"
                owner={{ workspaceId, disabled, blocked, onRequestWorkspace }}
              />
              <Slot name="conversation.composer.dock" owner={{ workspaceId }} />
            </div>
          </div>
        </Slot>
      </div>
    );
  });
  slots.registerFactory(
    'conversation.content',
    function ConversationResource(props) {
      return <BoundConversation key={composerIdentity(props.scope, props.workspaceId)} {...props} />;
    },
    {
      scope: 'session-maybe',
      slots: {
        views: { scope: 'session', component: Views },
        widthControls: { scope: 'root', component: Width },
      },
      children: {
        'conversation.header': { kind: 'single', scope: 'session-maybe' },
        'conversation.session': { kind: 'single', scope: 'session' },
        'conversation.hero.frame': { kind: 'hoc', scope: 'root' },
        'conversation.hero.brand.mark': { kind: 'single', scope: 'root' },
        'conversation.hero.workspace': { kind: 'single', scope: 'root' },
        'conversation.hero.agentPreset': { kind: 'single', scope: 'session-maybe' },
        'conversation.hero.options': { kind: 'list', scope: 'session' },
        'conversation.composer': { kind: 'chain', scope: 'session-maybe' },
        'conversation.composer.dock': { kind: 'list', scope: 'session-maybe' },
      },
    },
  );
  const Content = slots.factory('conversation.content');
  slots.register('main.conversation', Content, {});
  slots.register(
    'conversation.session',
    function ConversationSession({ workspaceId, navigation }) {
      if (!navigation.selected) return null;
      const { viewRequest, openView, completeViewRequest } = navigation;
      return (
        <Slot
          name="conversation.view"
          only={navigation.selected}
          owner={{ workspaceId, viewRequest, openView, completeViewRequest }}
        />
      );
    },
    { children: { 'conversation.view': { kind: 'list', scope: 'session' } } },
  );
  slots.register(
    'conversation.view',
    function Chat() {
      return <Slot name="conversation.chat.flow" />;
    },
    {
      id: 'chat',
      order: -100,
      metadata: { title: { en: 'Chat', zh: '聊天' } },
      children: { 'conversation.chat.flow': { kind: 'single', scope: 'session' } },
    },
  );
  slots.register(
    'conversation.hero.brand.mark',
    function BrandMark() {
      return <img src="/logo.svg" width="52" height="52" alt="" />;
    },
    {},
  );
  slots.register(
    'conversation.session.header.views.actions',
    slots.bind(
      (_owner: Observable<SlotProps<'conversation.session.header.views.actions'>>) => ({}),
      'conversation',
    )(function ViewActions({ entries, onOpen, onPinnedChange, onDismiss, t }) {
      return (
        <div role="menu">
          {entries.map((entry) => (
            <div key={entry.id} className="ui-row">
              <Button
                variant="quiet"
                role="menuitem"
                aria-current={entry.active ? 'page' : undefined}
                onClick={() => {
                  onOpen(entry.id);
                  onDismiss();
                }}
              >
                {entry.label}
              </Button>
              {entry.id !== 'chat' && (
                <Button
                  variant="quiet"
                  aria-pressed={entry.pinned}
                  aria-label={t(entry.pinned ? 'unpinView' : 'pinView', { name: entry.label })}
                  onClick={() => onPinnedChange(entry.id, !entry.pinned)}
                >
                  {t(entry.pinned ? 'unpin' : 'pin')}
                </Button>
              )}
            </div>
          ))}
        </div>
      );
    }),
    { id: 'views' },
  );
  slots.register(
    'conversation.header',
    slots.bind(
      (_owner: Observable<SlotProps<'conversation.header'>>) => ({}),
      'conversation',
    )(function ConversationHeader({ scope, workspaceId, navigation, hideChrome = false, t }) {
      if (hideChrome) return null;
      return (
        <header className="conversation-header">
          <Slot name="conversation.header.leading" />
          {scope.kind === 'session' ? (
            <Slot name="conversation.session.header" owner={{ workspaceId, navigation }} />
          ) : (
            <h1>{t('newConversation')}</h1>
          )}
        </header>
      );
    }),
    {
      children: {
        'conversation.header.leading': { kind: 'single', scope: 'root' },
        'conversation.session.header': { kind: 'single', scope: 'session' },
      },
    },
  );
  slots.register(
    'conversation.session.header',
    slots.bind(
      (_owner: Observable<SlotProps<'conversation.session.header'>>) => ({ hooks: { sessions } }),
      'conversation',
    )(function SessionHeader(props) {
      const { scope, navigation, useSessions, t } = props;
      const title = useSessions((entries) => entries.find(({ id }) => id === scope.sessionId)?.title);
      return (
        <div className="conversation-session-header">
          <div className="ui-row">
            <div className="ui-fill">
              <h1>{title ?? t('newConversation')}</h1>
              <Slot name="conversation.session.header.lineage" />
            </div>
            <div className="ui-actions">
              <Slot name="conversation.session.header.actions" />
              <Slot name="conversation.session.header.utilities" />
              <Slot name="conversation.session.header.corner" />
            </div>
          </div>
          {navigation.entries.length > 1 && <ViewNavigation {...props} />}
        </div>
      );
    }),
    {
      children: {
        'conversation.session.header.lineage': { kind: 'single', scope: 'session' },
        'conversation.session.header.actions': { kind: 'list', scope: 'session' },
        'conversation.session.header.utilities': { kind: 'list', scope: 'session' },
        'conversation.session.header.corner': { kind: 'single', scope: 'session' },
        'conversation.session.header.views.actions': { kind: 'list', scope: 'root' },
      },
    },
  );
}
