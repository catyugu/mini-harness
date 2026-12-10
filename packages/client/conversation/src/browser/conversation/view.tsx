import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Context } from 'mini-harness/cordis';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { isRunning } from '@mini-harness/conversation-execution/stream';
import type { RunProjectionState } from '../run-projection-api.ts';
import { hasContent } from './timeline.ts';
import { RunSummary } from './run-summary.tsx';
import { QueueView } from './queue-view.tsx';

function runStatus(state: RunProjectionState, waitingForUser: boolean) {
  if (state.status === 'loading') return 'Loading conversation…';
  if (state.status === 'cancelling') return 'Cancelling…';
  if (waitingForUser) return isRunning(state.run) ? '' : 'Waiting for user…';
  if (state.status === 'reconnecting') return 'Reconnecting…';
  if (state.run?.state === 'queued') return 'Queued…';
  const activity = [...state.records].reverse().find((record) => record.activity)?.activity;
  return activity ?? (isRunning(state.run) ? 'Thinking…' : '');
}

export function mountConversationLayout(ctx: Context) {
  const {
    miniSelection: selection,
    miniSessions: sessions,
    miniRunProjection: runs,
    miniComposer: composer,
  } = ctx;
  const readSession = () => sessions.find(selection.activeConversation);
  const subscribeSession = (listener: () => void) => {
    const removeSelection = ctx.on('selection/changed', listener);
    const removeSession = sessions.subscribe(listener, ctx.fiber.signal);
    return () => {
      removeSelection();
      removeSession();
    };
  };
  const subscribeRun = (listener: () => void) =>
    runs.subscribe(
      ['history', 'run', 'queue', 'status', 'records', 'loadError', 'connectionError'],
      listener,
    );

  const updateTitle = () => ctx.miniHeader.setTitle(readSession()?.title ?? 'New conversation');
  ctx.effect(() => subscribeSession(updateTitle));
  updateTitle();

  const slots = ctx.miniSlots;
  const welcomeOutlet = slots.declare('workspace.welcome', 'single');
  const historyOutlet = slots.declare('conversation.history', 'single');
  const headerOutlet = slots.declare('conversation.composer-header', 'list');
  const composerOutlet = slots.declare('conversation.composer-view', 'single');
  const footerOutlet = slots.declare('conversation.composer-footer', 'list');
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);

  function Feedback() {
    const [message, setMessage] = useState<unknown>();
    useEffect(() => {
      const listener = (error?: unknown) => setMessage(() => error);
      const removeFeedback = ctx.on('conversation/feedback', listener);
      const removeError = ctx.on('browser/error', listener);
      const removeSelection = ctx.on('selection/changed', () => listener());
      return () => {
        removeFeedback();
        removeError();
        removeSelection();
      };
    }, []);
    return (
      <div
        id="operationFeedback"
        className={message === undefined || typeof message === 'string' ? 'status' : 'status error'}
        role="status"
      >
        {message instanceof Error ? message.message : String(message ?? '')}
      </div>
    );
  }

  ctx.miniSlots.register(
    'app.body',
    function Conversation({ signal }) {
      const state = useSyncExternalStore(subscribeRun, runs.get);
      const awaitingAcceptance = useSyncExternalStore(
        composer.subscribe,
        () => composer.draft().awaitingAcceptance,
      );
      const attachmentError = useSyncExternalStore(
        composer.subscribe,
        () => composer.draft().attachmentError,
      );
      const submissionError = useSyncExternalStore(
        composer.subscribe,
        () => composer.draft().submissionError,
      );
      const session = useSyncExternalStore(subscribeSession, readSession);
      const busy = state.status === 'loading' || awaitingAcceptance;
      const showWelcome = !busy && !isRunning(state.run) && !state.history?.timeline.some(hasContent);
      function cancel(id?: string) {
        if (!signal.aborted) void runs.cancelQueue(id)?.catch(report);
      }
      return (
        <div className="conversation">
          <section id="welcome" className="welcome" hidden={!showWelcome}>
            <img src="/logo.svg" width="52" height="52" alt="" />
            <h1>What are we working on?</h1>
            <div id="workspaceWelcome">
              <Slot outlet={welcomeOutlet} />
            </div>
          </section>
          <div id="conversationHistory" hidden={showWelcome}>
            <Slot outlet={historyOutlet} />
          </div>
          <RunSummary run={state.run} waitingForUser={session?.waitingForUser ?? false} />
          <div className="composer-wrap ui-content-width">
            <div id="composerHeader" className="ui-pane-list">
              <Slot outlet={headerOutlet} />
            </div>
            <QueueView queue={state.queue} cancel={cancel} />
            <div id="status" className="status" role="status">
              {runStatus(state, session?.waitingForUser ?? false)}
            </div>
            <div id="runError" className="status error" role="status">
              {state.loadError ?? state.connectionError}
            </div>
            <div id="logError" className="status error" role="status">
              {session?.logError}
            </div>
            <Feedback />
            <div id="attachmentError" className="status error" role="status">
              {attachmentError}
            </div>
            <div id="submissionError" className="status error" role="status">
              {submissionError}
            </div>
            <div id="composerOutlet">
              <Slot outlet={composerOutlet} />
            </div>
            <div id="composerFooter">
              <Slot outlet={footerOutlet} />
            </div>
          </div>
        </div>
      );
    },
    { key: 'conversation' },
  );
}
