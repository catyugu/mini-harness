import type { Context } from 'mini-harness/cordis';
import { useState } from 'react';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { isRunning } from '@mini-harness/conversation/stream';
import type { FactoryViewProps, SlotProps, SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { IconButton } from '@mini-harness/ui-components';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { SessionState } from '../session-data/api.ts';
import type {} from '../conversation-api.ts';
import { hasContent } from './timeline.ts';
import { RunSummary } from './run-summary.tsx';
import { QueueView } from './queue-view.tsx';

export const emptySession: Observable<SessionState | undefined> = {
  getSnapshot: () => undefined,
  subscribe: () => () => {},
};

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

  slots.register(
    'main',
    slots.bind(
      (_owner: Observable<SlotViewProps<'root'>>) => ({
        hooks: { selection: ctx.miniSelection },
      }),
      ({ useSelection }) => {
        const selected = useSelection((value) => value);
        return (
          <Slot
            name="main.conversation"
            scope={selected.sessionId ? { kind: 'session', sessionId: selected.sessionId } : { kind: 'root' }}
            owner={{ workspaceId: selected.workspaceId }}
          />
        );
      },
      'conversation',
    ),
    { key: 'conversation', children: { 'main.conversation': { kind: 'single', scope: 'session-maybe' } } },
  );
  const Views = ({ workspaceId, view, hideChrome }: SlotProps<'conversation.session'>) => (
    <Slot
      name="conversation.session"
      owner={{
        workspaceId,
        ...(view === undefined ? {} : { view }),
        ...(hideChrome === undefined ? {} : { hideChrome }),
      }}
    />
  );
  const WidthControls = ({ wide, setWide }: SlotProps<'conversation.session.header.views.actions'>) => (
    <Slot name="conversation.session.header.views.actions" owner={{ wide, setWide }} />
  );
  slots.registerFactory(
    'conversation.content',
    slots.bind(
      (owner: Observable<FactoryViewProps<'conversation.content'>>, signal) => {
        const { scope, workspaceId } = owner.getSnapshot();
        const session = scope.kind === 'session' ? sessions.acquire(scope.sessionId, signal) : undefined;
        const model = ctx.miniComposer.forScope(scope, signal, workspaceId);
        return {
          hooks: {
            session: session ?? emptySession,
            composer: model,
            failures,
          },
          cancel: (id?: string) => {
            void session?.cancelQueue(id).catch((error) => {
              if (!signal.aborted) ctx.emit('conversation/feedback', error, model.identity);
            });
          },
        };
      },
      function Conversation({
        scope,
        workspaceId,
        view,
        hideChrome,
        components,
        useSession,
        useComposer,
        useFailures,
        cancel,
        t,
        formatError,
      }) {
        const state = useSession((value) => value);
        const draft = useComposer((value) => value);
        const failure = useFailures((value) => value);
        const message = draft.feedback ?? failure;
        const summary = state?.data?.summary;
        const [wide, setWide] = useState(false);
        const welcome =
          !(state?.connection === 'loading' || draft.awaitingAcceptance) &&
          !isRunning(state?.data?.run) &&
          !state?.data?.timeline.some(hasContent);
        const owner = {
          workspaceId,
          ...(view === undefined ? {} : { view }),
          ...(hideChrome === undefined ? {} : { hideChrome }),
        };
        return (
          <div className={wide ? 'conversation conversation-wide' : 'conversation'}>
            <Slot name="conversation.header" owner={owner} />
            <div className="conversation-width-controls">
              <components.widthControls wide={wide} setWide={setWide} />
            </div>
            {welcome ? (
              <Slot name="conversation.hero.frame" owner={{ workspaceId }}>
                <section className="welcome">
                  <Slot name="conversation.hero.brand.mark" />
                  <h1>{t('welcome')}</h1>
                  <Slot name="conversation.hero.workspace" owner={{ workspaceId }} />
                  <Slot name="conversation.hero.agentPreset" owner={{ workspaceId }} />
                  {scope.kind === 'session' && (
                    <Slot name="conversation.hero.options" scope={scope} owner={{ workspaceId }} />
                  )}
                </section>
              </Slot>
            ) : (
              scope.kind === 'session' && (
                <div className="conversation-history">
                  <components.views {...owner} scope={scope} />
                </div>
              )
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
              <Slot name="conversation.composer" owner={{ workspaceId }} />
              <Slot name="conversation.composer.dock" owner={{ workspaceId }} />
            </div>
          </div>
        );
      },
      'conversation',
    ),
    {
      scope: 'session-maybe',
      slots: {
        views: { scope: 'session', component: Views },
        widthControls: { scope: 'root', component: WidthControls },
      },
      children: {
        'conversation.header': { kind: 'single', scope: 'session-maybe' },
        'conversation.session': { kind: 'single', scope: 'session' },
        'conversation.hero.frame': { kind: 'hoc', scope: 'root' },
        'conversation.hero.brand.mark': { kind: 'single', scope: 'root' },
        'conversation.hero.workspace': { kind: 'single', scope: 'root' },
        'conversation.hero.agentPreset': { kind: 'single', scope: 'session-maybe' },
        'conversation.hero.options': { kind: 'list', scope: 'session' },
        'conversation.session.header.views.actions': { kind: 'list', scope: 'root' },
        'conversation.composer': { kind: 'chain', scope: 'session-maybe' },
        'conversation.composer.dock': { kind: 'list', scope: 'session-maybe' },
      },
    },
  );
  const Content = slots.factory('conversation.content');
  slots.register(
    'main.conversation',
    ({ scope, ...owner }) => (
      <Content
        key={scope.kind === 'session' ? scope.sessionId : owner.workspaceId}
        {...owner}
        scope={scope}
      />
    ),
    {},
  );
  slots.register(
    'conversation.session',
    ({ workspaceId, view }: SlotProps<'conversation.session'>) => (
      <>
        <Slot name="conversation.chat.flow" />
        <Slot name="conversation.view" owner={{ workspaceId, ...(view === undefined ? {} : { view }) }} />
      </>
    ),
    {
      children: {
        'conversation.chat.flow': { kind: 'single', scope: 'session' },
        'conversation.view': { kind: 'list', scope: 'session' },
      },
    },
  );
  slots.register(
    'conversation.hero.brand.mark',
    () => <img src="/logo.svg" width="52" height="52" alt="" />,
    {},
  );
  slots.register(
    'conversation.session.header.views.actions',
    slots.bind(
      (_owner: Observable<SlotProps<'conversation.session.header.views.actions'>>) => ({}),
      ({ wide, setWide, t }) => (
        <IconButton
          name={{ path: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4' }}
          label={t(wide ? 'narrowView' : 'wideView')}
          aria-pressed={wide}
          onClick={() => setWide(!wide)}
        />
      ),
      'conversation',
    ),
    { id: 'width' },
  );
  slots.register(
    'conversation.header',
    slots.bind(
      (_owner: Observable<SlotProps<'conversation.header'>>) => ({}),
      ({ scope, workspaceId, hideChrome = false, t }) => {
        if (hideChrome) return null;
        return (
          <header className="conversation-header">
            <Slot name="conversation.header.leading" />
            {scope.kind === 'session' ? (
              <Slot name="conversation.session.header" owner={{ workspaceId, hideChrome }} />
            ) : (
              <h1>{t('newConversation')}</h1>
            )}
          </header>
        );
      },
      'conversation',
    ),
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
      (_owner: Observable<SlotProps<'conversation.session.header'>>) => ({
        hooks: { sessions },
      }),
      ({ scope, hideChrome, useSessions, t }) => {
        const title = useSessions((entries) => entries.find(({ id }) => id === scope.sessionId)?.title);
        return (
          <>
            <div className="ui-fill">
              <h1>{title ?? t('newConversation')}</h1>
              <Slot name="conversation.session.header.lineage" />
            </div>
            <div className="ui-actions" hidden={hideChrome}>
              <Slot name="conversation.session.header.actions" />
              <Slot name="conversation.session.header.utilities" />
              <Slot name="conversation.session.header.corner" />
            </div>
          </>
        );
      },
      'conversation',
    ),
    {
      children: {
        'conversation.session.header.lineage': { kind: 'single', scope: 'session' },
        'conversation.session.header.actions': { kind: 'list', scope: 'session' },
        'conversation.session.header.utilities': { kind: 'list', scope: 'session' },
        'conversation.session.header.corner': { kind: 'single', scope: 'session' },
      },
    },
  );
}
