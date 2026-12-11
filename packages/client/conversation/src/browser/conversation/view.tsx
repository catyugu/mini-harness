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
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  let feedback: unknown;
  const changes = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const setFeedback = (value?: unknown) => {
    feedback = value;
    changes.notify();
  };
  ctx.on('conversation/feedback', setFeedback);
  ctx.on('browser/error', setFeedback);
  ctx.on('selection/changed', () => setFeedback());
  const feedbackSource = { getSnapshot: () => feedback, subscribe: changes.subscribe };

  slots.register(
    'main',
    slots.bind(
      (_owner: Observable<SlotViewProps<'root'>>) => ({
        hooks: { selection: ctx.miniSelection },
        outlet: slots.outlet('main.conversation'),
      }),
      ({ useSelection, outlet }) => {
        const selected = useSelection((value) => value);
        return (
          <Slot
            outlet={outlet}
            scope={selected.sessionId ? { kind: 'session', sessionId: selected.sessionId } : { kind: 'root' }}
            owner={{ workspaceId: selected.workspaceId }}
          />
        );
      },
      'conversation',
    ),
    { key: 'conversation', children: { 'main.conversation': { kind: 'single', scope: 'session-maybe' } } },
  );
  const Views = slots.bind(
    (_owner: Observable<SlotProps<'conversation.session'>>) => ({
      outlet: slots.outlet('conversation.session'),
    }),
    ({ outlet, workspaceId, view, hideChrome }) => (
      <Slot
        outlet={outlet}
        owner={{
          workspaceId,
          ...(view === undefined ? {} : { view }),
          ...(hideChrome === undefined ? {} : { hideChrome }),
        }}
      />
    ),
    'conversation',
  );
  const WidthControls = slots.bind(
    (_owner: Observable<SlotProps<'conversation.session.header.views.actions'>>) => ({
      outlet: slots.outlet('conversation.session.header.views.actions'),
    }),
    ({ outlet, wide, setWide }) => <Slot outlet={outlet} owner={{ wide, setWide }} />,
    'conversation',
  );
  slots.registerFactory(
    'conversation.content',
    slots.bind(
      (owner: Observable<FactoryViewProps<'conversation.content'>>, signal) => {
        const { scope, workspaceId } = owner.getSnapshot();
        const session = scope.kind === 'session' ? sessions.acquire(scope.sessionId, signal) : undefined;
        return {
          hooks: {
            session: session ?? emptySession,
            composer: ctx.miniComposer.forScope(scope, signal, workspaceId),
            feedback: feedbackSource,
          },
          outlets: {
            header: slots.outlet('conversation.header'),
            frame: slots.outlet('conversation.hero.frame'),
            brand: slots.outlet('conversation.hero.brand.mark'),
            workspace: slots.outlet('conversation.hero.workspace'),
            agent: slots.outlet('conversation.hero.agentPreset'),
            options: slots.outlet('conversation.hero.options'),
            composer: slots.outlet('conversation.composer'),
            dock: slots.outlet('conversation.composer.dock'),
          },
          cancel: (id?: string) => {
            void session?.cancelQueue(id).catch((error) => {
              if (!signal.aborted) report(error);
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
        useFeedback,
        outlets,
        cancel,
        t,
        formatError,
      }) {
        const state = useSession((value) => value);
        const draft = useComposer((value) => value);
        const message = useFeedback((value) => value);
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
            <Slot outlet={outlets.header} owner={owner} />
            <div className="conversation-width-controls">
              <components.widthControls wide={wide} setWide={setWide} />
            </div>
            {welcome ? (
              <Slot outlet={outlets.frame} owner={{ workspaceId }}>
                <section id="welcome" className="welcome">
                  <Slot outlet={outlets.brand} />
                  <h1>{t('welcome')}</h1>
                  <div id="workspaceWelcome">
                    <Slot outlet={outlets.workspace} owner={{ workspaceId }} />
                  </div>
                  <Slot outlet={outlets.agent} owner={{ workspaceId }} />
                  {scope.kind === 'session' && (
                    <Slot outlet={outlets.options} scope={scope} owner={{ workspaceId }} />
                  )}
                </section>
              </Slot>
            ) : (
              scope.kind === 'session' && (
                <div id="conversationHistory">
                  <components.views {...owner} scope={scope} />
                </div>
              )
            )}
            <RunSummary t={t} state={state} waitingForUser={summary?.waitingForUser ?? false} />
            <div className="composer-wrap ui-content-width">
              <QueueView queue={state?.data?.queue ?? []} cancel={cancel} t={t} />
              <div id="runError" className="status error" role="status">
                {state?.error === undefined ? '' : formatError(state.error)}
              </div>
              <div id="logError" className="status error" role="status">
                {summary?.logError}
              </div>
              <div
                id="operationFeedback"
                className={message === undefined || typeof message === 'string' ? 'status' : 'status error'}
                role="status"
              >
                {message === undefined ? '' : formatError(message)}
              </div>
              <div id="attachmentError" className="status error" role="status">
                {draft.attachmentError === undefined ? '' : formatError(draft.attachmentError)}
              </div>
              <div id="submissionError" className="status error" role="status">
                {draft.submissionError === undefined ? '' : formatError(draft.submissionError)}
              </div>
              <div id="composerOutlet">
                <Slot outlet={outlets.composer} owner={{ workspaceId }} />
              </div>
              <div id="composerFooter">
                <Slot outlet={outlets.dock} owner={{ workspaceId }} />
              </div>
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
    ({ workspaceId, scope }) => (
      <Content
        key={scope.kind === 'session' ? scope.sessionId : workspaceId}
        workspaceId={workspaceId}
        scope={scope}
      />
    ),
    {},
  );
  slots.register(
    'conversation.session',
    slots.bind(
      (_owner: Observable<SlotProps<'conversation.session'>>) => ({
        flow: slots.outlet('conversation.chat.flow'),
        views: slots.outlet('conversation.view'),
      }),
      ({ flow, views, workspaceId, view }) => (
        <>
          <Slot outlet={flow} />
          <Slot outlet={views} owner={{ workspaceId, ...(view === undefined ? {} : { view }) }} />
        </>
      ),
      'conversation',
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
      (_owner: Observable<SlotProps<'conversation.header'>>) => ({
        leading: slots.outlet('conversation.header.leading'),
        session: slots.outlet('conversation.session.header'),
      }),
      ({ scope, workspaceId, hideChrome = false, leading, session, t }) => {
        if (hideChrome) return null;
        return (
          <header className="conversation-header">
            <Slot outlet={leading} />
            {scope.kind === 'session' ? (
              <Slot outlet={session} owner={{ workspaceId, hideChrome }} />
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
        lineage: slots.outlet('conversation.session.header.lineage'),
        actions: slots.outlet('conversation.session.header.actions'),
        utilities: slots.outlet('conversation.session.header.utilities'),
        corner: slots.outlet('conversation.session.header.corner'),
      }),
      ({ scope, hideChrome, useSessions, lineage, actions, utilities, corner, t }) => {
        const title = useSessions((entries) => entries.find(({ id }) => id === scope.sessionId)?.title);
        return (
          <>
            <div className="ui-fill">
              <h1>{title ?? t('newConversation')}</h1>
              <Slot outlet={lineage} />
            </div>
            <div className="ui-actions" hidden={hideChrome}>
              <Slot outlet={actions} />
              <Slot outlet={utilities} />
              <Slot outlet={corner} />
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
