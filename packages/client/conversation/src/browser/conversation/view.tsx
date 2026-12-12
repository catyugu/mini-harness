import type { Context } from 'mini-harness/cordis';
import { Slot } from '@mini-harness/ui-renderer/browser/slot';
import { isRunning } from '@mini-harness/conversation/stream';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { hasContent } from './timeline.ts';
import { RunSummary } from './run-summary.tsx';
import { QueueView } from './queue-view.tsx';
import { createNotifier } from '@mini-harness/ui-runtime/observable';

export function mountConversationLayout(ctx: Context) {
  const { miniSelection: selection, miniSessions: sessions, miniComposer: composer } = ctx;
  const current = ctx.miniSessions.current;
  const titleChanges = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const titleSource = {
    getSnapshot: () => sessions.find(selection.activeConversation)?.title,
    subscribe: titleChanges.subscribe,
  };
  ctx.on('selection/changed', () => titleChanges.notify());
  ctx.effect(() => sessions.subscribe(() => titleChanges.notify()));

  const slots = ctx.miniSlots;
  slots.register(
    'header.title',
    slots.bind(
      (_owner: SlotViewProps) => ({ hooks: { title: titleSource } }),
      function Title({ useTitle, t }) {
        const title = useTitle((value) => value);
        return <strong id="viewTitle">{title ?? t('newConversation')}</strong>;
      },
      'conversation',
    ),
  );
  const welcomeOutlet = slots.declare('workspace.welcome', 'single');
  const historyOutlet = slots.declare('conversation.history', 'single');
  const headerOutlet = slots.declare('conversation.composer-header', 'list');
  const composerOutlet = slots.declare('conversation.composer-view', 'single');
  const footerOutlet = slots.declare('conversation.composer-footer', 'list');
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);

  let feedback: unknown;
  const feedbackChanges = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  function setFeedback(value?: unknown) {
    feedback = value;
    feedbackChanges.notify();
  }
  ctx.on('conversation/feedback', setFeedback);
  ctx.on('browser/error', setFeedback);
  ctx.on('selection/changed', () => setFeedback());
  const feedbackSource = {
    getSnapshot: () => feedback,
    subscribe: feedbackChanges.subscribe,
  };

  ctx.miniSlots.register(
    'main',
    slots.bind(
      (owner: SlotViewProps) => ({
        hooks: { session: current, composer, feedback: feedbackSource },
        outlets: { welcomeOutlet, historyOutlet, headerOutlet, composerOutlet, footerOutlet },
        cancel(id?: string) {
          const visit = current.signal;
          void current
            .current()
            ?.cancelQueue(id)
            .catch((error) => {
              if (!owner.signal.aborted && !visit.aborted) report(error);
            });
        },
      }),
      function Conversation({ useSession, useComposer, useFeedback, outlets, cancel, t, formatError }) {
        const state = useSession((value) => value);
        const draft = useComposer((value) => value);
        const session = state?.data?.summary;
        const message = useFeedback((value) => value);
        const runError = state?.error;
        let feedback = '';
        if (typeof message === 'string') feedback = message;
        else if (message !== undefined) feedback = formatError(message);
        const { welcomeOutlet, historyOutlet, headerOutlet, composerOutlet, footerOutlet } = outlets;
        const busy = state?.connection === 'loading' || draft.awaitingAcceptance;
        const showWelcome = !busy && !isRunning(state?.data?.run) && !state?.data?.timeline.some(hasContent);
        return (
          <div className="conversation">
            <section id="welcome" className="welcome" hidden={!showWelcome}>
              <img src="/logo.svg" width="52" height="52" alt="" />
              <h1>{t('welcome')}</h1>
              <div id="workspaceWelcome">
                <Slot outlet={welcomeOutlet} />
              </div>
            </section>
            <div id="conversationHistory" hidden={showWelcome}>
              <Slot outlet={historyOutlet} />
            </div>
            <RunSummary t={t} state={state} waitingForUser={session?.waitingForUser ?? false} />
            <div className="composer-wrap ui-content-width">
              <div id="composerHeader" className="ui-pane-list">
                <Slot outlet={headerOutlet} />
              </div>
              <QueueView queue={state?.data?.queue ?? []} cancel={cancel} t={t} />
              <div id="runError" className="status error" role="status">
                {runError === undefined ? '' : formatError(runError)}
              </div>
              <div id="logError" className="status error" role="status">
                {session?.logError}
              </div>
              <div
                id="operationFeedback"
                className={message === undefined || typeof message === 'string' ? 'status' : 'status error'}
                role="status"
              >
                {feedback}
              </div>
              <div id="attachmentError" className="status error" role="status">
                {draft.attachmentError === undefined ? '' : formatError(draft.attachmentError)}
              </div>
              <div id="submissionError" className="status error" role="status">
                {draft.submissionError === undefined ? '' : formatError(draft.submissionError)}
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
      'conversation',
    ),
    {
      key: ctx.miniPages.mainKey,
      children: [
        'workspace.welcome',
        'conversation.history',
        'conversation.composer-header',
        'conversation.composer-view',
        'conversation.composer-footer',
      ],
    },
  );
}
