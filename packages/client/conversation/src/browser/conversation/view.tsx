import type { Context } from 'mini-harness/cordis';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { isRunning } from '@mini-harness/conversation-execution/stream';
import type { SessionState } from '../session-data/api.ts';
import type { SlotViewProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { bindSelectedSession } from './session-binding.ts';
import { hasContent } from './timeline.ts';
import { RunSummary } from './run-summary.tsx';
import { QueueView } from './queue-view.tsx';

function runStatus(
  state: Readonly<SessionState> | undefined,
  waitingForUser: boolean,
  t: TranslateNS<'conversation'>,
) {
  if (state?.status === 'loading') return t('loadingConversation');
  if (state?.status === 'cancelling') return t('cancelling');
  if (waitingForUser) return isRunning(state?.run) ? '' : t('waitingProgress');
  if (state?.status === 'reconnecting') return t('reconnecting');
  if (state?.run?.state === 'queued') return t('queuedProgress');
  const activity = [...(state?.records ?? [])].reverse().find((record) => record.activity)?.activity;
  return activity ?? (isRunning(state?.run) ? t('thinking') : '');
}

export function mountConversationLayout(ctx: Context) {
  const { miniSelection: selection, miniSessions: sessions, miniComposer: composer } = ctx;
  const current = bindSelectedSession(ctx);
  const updateTitle = () =>
    ctx.miniHeader.setTitle(
      sessions.find(selection.activeConversation)?.title ?? { en: 'New conversation', zh: '新建对话' },
    );
  ctx.on('selection/changed', updateTitle);
  ctx.effect(() => sessions.subscribe(updateTitle));
  updateTitle();

  const slots = ctx.miniSlots;
  const welcomeOutlet = slots.declare('workspace.welcome', 'single');
  const historyOutlet = slots.declare('conversation.history', 'single');
  const headerOutlet = slots.declare('conversation.composer-header', 'list');
  const composerOutlet = slots.declare('conversation.composer-view', 'single');
  const footerOutlet = slots.declare('conversation.composer-footer', 'list');
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);

  let feedback: unknown;
  const feedbackListeners = new Set<() => void>();
  function setFeedback(value?: unknown) {
    feedback = value;
    for (const notify of feedbackListeners) {
      try {
        notify();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  }
  ctx.on('conversation/feedback', setFeedback);
  ctx.on('browser/error', setFeedback);
  ctx.on('selection/changed', () => setFeedback());
  const feedbackSource = {
    getSnapshot: () => feedback,
    subscribe(listener: () => void) {
      feedbackListeners.add(listener);
      return () => feedbackListeners.delete(listener);
    },
  };

  ctx.miniSlots.register(
    'app.body',
    slots.bind(
      (_owner: SlotViewProps) => ({
        hooks: { session: current, composer, selection, sessions, feedback: feedbackSource },
        outlets: { welcomeOutlet, historyOutlet, headerOutlet, composerOutlet, footerOutlet },
        cancel(id?: string) {
          void current.current()?.cancelQueue(id).catch(report);
        },
      }),
      function Conversation({
        useSession,
        useComposer,
        useSelection,
        useSessions,
        useFeedback,
        outlets,
        cancel,
        t,
        formatError,
      }) {
        const state = useSession((value) => value);
        const draft = useComposer((value) => value);
        const selected = useSelection((value) => value.sessionId);
        const session = useSessions((values) => values.find((item) => item.id === selected));
        const message = useFeedback((value) => value);
        const runError = state?.loadError ?? state?.connectionError;
        let feedback = '';
        if (typeof message === 'string') feedback = message;
        else if (message !== undefined) feedback = formatError(message);
        const { welcomeOutlet, historyOutlet, headerOutlet, composerOutlet, footerOutlet } = outlets;
        const busy = state?.status === 'loading' || draft.awaitingAcceptance;
        const showWelcome = !busy && !isRunning(state?.run) && !state?.history?.timeline.some(hasContent);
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
            <RunSummary t={t} run={state?.run} waitingForUser={session?.waitingForUser ?? false} />
            <div className="composer-wrap ui-content-width">
              <div id="composerHeader" className="ui-pane-list">
                <Slot outlet={headerOutlet} />
              </div>
              <QueueView queue={state?.queue ?? []} cancel={cancel} t={t} />
              <div id="status" className="status" role="status">
                {runStatus(state, session?.waitingForUser ?? false, t)}
              </div>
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
    { key: 'conversation' },
  );
}
