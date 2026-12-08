import { useLayoutEffect, useRef, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import { Slot } from '@mini-harness/ui-slots/browser/api';
import { onView } from '@mini-harness/ui-runtime/view-events';
import { isRunning } from '@mini-harness/conversation-execution/stream';
import { hasContent } from './timeline.ts';
import { RunSummary } from './run-summary.tsx';
import { Queue } from './queue-view.tsx';
import { useDraft, useRunPart, useSelectedSession } from './view-state.ts';

function OperationFeedback({ ctx }: { ctx: Context }) {
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>();
  useLayoutEffect(() => {
    const lifetime = new AbortController();
    const report = (message: unknown) =>
      setFeedback({
        text: message instanceof Error ? message.message : String(message),
        error: typeof message !== 'string',
      });
    onView(ctx, lifetime.signal, 'conversation/feedback', report);
    onView(ctx, lifetime.signal, 'browser/error', report);
    onView(ctx, lifetime.signal, 'selection/changed', () => setFeedback(undefined));
    return () => lifetime.abort();
  }, [ctx]);
  return (
    <div id="operationFeedback" className={feedback?.error ? 'status error' : 'status'} role="status">
      {feedback?.text}
    </div>
  );
}

function RunStatus({ ctx }: { ctx: Context }) {
  const runs = ctx.miniRunProjection;
  const status = useRunPart(runs, 'status');
  const records = useRunPart(runs, 'records');
  const run = useRunPart(runs, 'run');
  const session = useSelectedSession(ctx);
  let text = '';
  if (status === 'loading') text = 'Loading conversation…';
  else if (status === 'cancelling') text = 'Cancelling…';
  else if (session?.waitingForUser) text = isRunning(run) ? '' : 'Waiting for user…';
  else if (status === 'reconnecting') text = 'Reconnecting…';
  else if (run?.state === 'queued') text = 'Queued…';
  else text = records.findLast((record) => record.activity)?.activity ?? (isRunning(run) ? 'Thinking…' : '');
  return (
    <div id="status" className="status" role="status">
      {text}
    </div>
  );
}

function ConversationLayout({ ctx }: { ctx: Context }) {
  const runs = ctx.miniRunProjection;
  const registry = ctx.miniSlots;
  const session = useSelectedSession(ctx);
  const run = useRunPart(runs, 'run');
  const status = useRunPart(runs, 'status');
  const history = useRunPart(runs, 'history');
  const queue = useRunPart(runs, 'queue');
  const loadError = useRunPart(runs, 'loadError');
  const connectionError = useRunPart(runs, 'connectionError');
  const draft = useDraft(ctx);
  const showWelcome =
    status !== 'loading' &&
    !draft.awaitingAcceptance &&
    !isRunning(run) &&
    !history?.timeline.some(hasContent);
  const composer = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const releases = [
      registry.define('conversation.composer-view', composer.current!, 'single'),
      registry.define('conversation.composer-footer', footer.current!),
      registry.define('conversation.history', messages.current!, 'single'),
      registry.define('conversation.composer-header', header.current!),
      registry.declare('workspace.welcome', 'single'),
    ];
    return () => releases.reverse().forEach((release) => release());
  }, [registry]);
  return (
    <div className="conversation">
      <section id="welcome" className="welcome" hidden={!showWelcome}>
        <img src="/logo.svg" width="52" height="52" alt="" />
        <h1>What are we working on?</h1>
        <div id="workspaceWelcome">
          <Slot registry={registry} name="workspace.welcome" />
        </div>
      </section>
      <div id="conversationHistory" ref={messages} hidden={showWelcome} />
      <RunSummary run={run} waitingForUser={session?.waitingForUser ?? false} />
      <div className="composer-wrap ui-content-width">
        <div id="composerHeader" className="ui-pane-list" ref={header} />
        <Queue
          queue={queue}
          cancel={(id) =>
            void runs.cancelQueue(id)?.catch((error) => ctx.emit('conversation/feedback', error))
          }
        />
        <RunStatus ctx={ctx} />
        <div id="runError" className="status error" role="status">
          {loadError ?? connectionError}
        </div>
        <div id="logError" className="status error" role="status">
          {session?.logError}
        </div>
        <OperationFeedback ctx={ctx} />
        <div id="attachmentError" className="status error" role="status">
          {draft.attachmentError}
        </div>
        <div id="submissionError" className="status error" role="status">
          {draft.submissionError}
        </div>
        <div id="composerOutlet" ref={composer} />
        <div id="composerFooter" ref={footer} />
      </div>
    </div>
  );
}

export function registerConversationLayout(ctx: Context) {
  const { miniSelection: selection, miniSessions: sessions } = ctx;
  const title = () =>
    ctx.miniHeader.setTitle(sessions.find(selection.activeConversation)?.title ?? 'New conversation');
  ctx.on('selection/changed', title);
  sessions.subscribe(title, ctx.fiber.signal);
  title();
  ctx.miniSlots.register('app.body', <ConversationLayout ctx={ctx} />);
}
