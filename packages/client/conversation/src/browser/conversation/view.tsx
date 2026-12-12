import css from '../style.module.css';
import type { Context } from '@catyugu/mini-harness/cordis';
import { isRunning } from '@mini-harness/conversation/stream';
import { Composer, type registerComposer } from './composer-view.tsx';
import { hasContent } from './timeline.ts';
import { RunSummary } from './run-summary.tsx';
import { QueueView } from './queue-view.tsx';
import { createNotifier } from '@mini-harness/ui-runtime/observable';

export function mountConversationLayout(ctx: Context, composerFace: ReturnType<typeof registerComposer>) {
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
  slots.inject('header.title', () =>
    slots.register(
      { name: 'header.title', inject: () => ({ hooks: { title: titleSource } }), locale: 'conversation' },
      function Title({ useTitle, t }) {
        const title = useTitle((value) => value);
        return <strong id="viewTitle">{title ?? t('newConversation')}</strong>;
      },
    ),
  );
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

  ctx.miniSlots.inject('main', () =>
    ctx.miniSlots.register(
      {
        name: 'main',
        key: ctx.miniPages.mainKey,
        children: {
          'workspace.welcome': { kind: 'single', scope: 'root' },
          'conversation.history': { kind: 'single', scope: 'session' },
          'conversation.composer-header': { kind: 'list', scope: 'session-maybe' },
          'conversation.composer-view': { kind: 'chain', scope: 'session-maybe' },
          'conversation.hero.frame': { kind: 'hoc', scope: 'session-maybe' },
          'conversation.composer-policy': { kind: 'single', scope: 'session-maybe' },
          'conversation.composer-primary': { kind: 'single', scope: 'session-maybe' },
          'conversation.composer-submit': { kind: 'single', scope: 'session-maybe' },
          'conversation.composer': { kind: 'list', scope: 'session-maybe' },
          'conversation.composer-footer': { kind: 'list', scope: 'session-maybe' },
        },
        inject: () => ({
          ...composerFace,
          hooks: { ...composerFace.hooks, session: current, composer, feedback: feedbackSource },
          cancelQueue(signal: AbortSignal, id?: string) {
            const visit = current.signal;
            void current
              .current()
              ?.cancelQueue(id)
              .catch((error) => {
                if (!signal.aborted && !visit.aborted) report(error);
              });
          },
        }),
        locale: 'conversation',
      },
      function Conversation(props) {
        const {
          signal,
          SessionProvider,
          useSession,
          useComposer,
          useFeedback,
          renderSlot,
          renderSlotChain,
          cancelQueue,
          t,
          formatError,
        } = props;
        const state = useSession((value) => value);
        const draft = useComposer((value) => value);
        const session = state?.data?.summary;
        const message = useFeedback((value) => value);
        const runError = state?.error;
        let feedback = '';
        if (typeof message === 'string') feedback = message;
        else if (message !== undefined) feedback = formatError(message);
        const busy = state?.connection === 'loading' || draft.awaitingAcceptance;
        const showWelcome = !busy && !isRunning(state?.data?.run) && !state?.data?.timeline.some(hasContent);
        return (
          <SessionProvider session={session?.id}>
            <div id="conversation" className={css.conversation!}>
              {renderSlot(
                'conversation.hero.frame',
                { hero: showWelcome },
                {
                  children: (
                    <>
                      <section id="welcome" className={css.welcome!} hidden={!showWelcome}>
                        <img src="/logo.svg" width="52" height="52" alt="" />
                        <h1>{t('welcome')}</h1>
                        <div id="workspaceWelcome" className={css.workspaceWelcome!}>
                          {renderSlot('workspace.welcome', {})}
                        </div>
                      </section>
                      <div id="conversationHistory" className={css.conversationHistory!} hidden={showWelcome}>
                        {session && renderSlot('conversation.history', {})}
                      </div>
                    </>
                  ),
                },
              )}
              <RunSummary t={t} state={state} waitingForUser={session?.waitingForUser ?? false} />
              <div className={css['composer-wrap']!}>
                <div id="composerHeader" className={css['composer-panes']!}>
                  {renderSlot('conversation.composer-header', {})}
                </div>
                <QueueView queue={state?.data?.queue ?? []} cancel={(id) => cancelQueue(signal, id)} t={t} />
                <div id="runError" className={`${css.status!} ${css.error!}`} role="status">
                  {runError === undefined ? '' : formatError(runError)}
                </div>
                <div id="logError" className={`${css.status!} ${css.error!}`} role="status">
                  {session?.logError}
                </div>
                <div
                  id="operationFeedback"
                  className={
                    message === undefined || typeof message === 'string'
                      ? css.status!
                      : `${css.status!} ${css.error!}`
                  }
                  role="status"
                >
                  {feedback}
                </div>
                <div id="attachmentError" className={`${css.status!} ${css.error!}`} role="status">
                  {draft.attachmentError === undefined ? '' : formatError(draft.attachmentError)}
                </div>
                <div id="submissionError" className={`${css.status!} ${css.error!}`} role="status">
                  {draft.submissionError === undefined ? '' : formatError(draft.submissionError)}
                </div>
                <div id="composerOutlet">
                  {renderSlotChain(
                    'conversation.composer-view',
                    { running: isRunning(state?.data?.run), hasInput: draft.hasInput },
                    { fallback: <Composer {...props} />, overlay: true },
                  )}
                </div>
                <div id="composerFooter">{renderSlot('conversation.composer-footer', {})}</div>
              </div>
            </div>
          </SessionProvider>
        );
      },
    ),
  );
}
