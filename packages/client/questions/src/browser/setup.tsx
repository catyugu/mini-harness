import './style.css';
import { useSyncExternalStore } from 'react';
import { Button, ConfigurationForm } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import type {} from '@mini-harness/client-conversation/browser/composer-api';
import type {} from '@mini-harness/client-conversation/browser/session-data';
import type {} from '@mini-harness/client-conversation/browser/selection';
import { toolCard, type ToolView } from '@mini-harness/client-conversation/browser/tool-record';
import { toolRecordId, toolRecordOwner } from '@mini-harness/conversation-execution/tool-record';
import type {} from '@mini-harness/client-settings/browser/api';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { type QuestionsSnapshot, toolName, waitSeconds } from '@mini-harness/questions/questions';
import { QuestionPane, questionStatus, type Draft } from './pane.tsx';

function registerSettings(ctx: Context) {
  const configuration = browserPluginSettings(ctx);
  ctx.miniSettingsRegistry.registerPlugin(browserPluginId(ctx), function QuestionConfiguration({ signal }) {
    return (
      <ConfigurationForm
        signal={signal}
        save={(data) => configuration.patch({ waitSeconds: Number(data.get('waitSeconds')) })}
      >
        <label className="ui-field">
          <span>Time to wait for an answer (seconds)</span>
          <input
            name="waitSeconds"
            type="number"
            min={waitSeconds.minimum}
            max={waitSeconds.maximum}
            required
            defaultValue={configuration.get<number>('waitSeconds')}
          />
        </label>
      </ConfigurationForm>
    );
  });
}

async function setup(ctx: Context) {
  const { miniSelection: selection } = ctx;
  const signal = ctx.fiber.signal;
  const path = (id: string) => '/sessions/' + encodeURIComponent(id) + '/questions';
  const store = new RemoteStore(async () => {
    const id = selection.activeConversation;
    if (!id) return null;
    const visit = selection.signal;
    try {
      const snapshot = await browserRequest<QuestionsSnapshot>(ctx, path(id), { signal: visit });
      return { ...snapshot, id, received: performance.now() };
    } catch (error) {
      if (visit.aborted) return null;
      throw error;
    }
  });
  const refresh = () => void store.refresh().catch((error) => ctx.emit('conversation/feedback', error));
  const drafts = new Map<string, Map<string, Draft>>();
  ctx.on('selection/changed', refresh);
  ctx.miniSessions.subscribe(() => {
    for (const id of drafts.keys()) if (!ctx.miniSessions.find(id)) drafts.delete(id);
  }, signal);

  ctx.miniProjections.register('questions', {
    sync(_revision, _reconnect, id) {
      if (!id || id === selection.activeConversation) return store.refresh();
    },
  });
  ctx.inject(['miniSettingsRegistry'], registerSettings);
  await store.refresh();
  if (signal.aborted) return;

  const paneId = (recordId: string) => 'question-pane-' + encodeURIComponent(recordId);
  const updates = new EventTarget();
  const publishDraft = () => updates.dispatchEvent(new Event('change'));
  const subscribeDrafts = (listener: () => void) => {
    updates.addEventListener('change', listener);
    return () => updates.removeEventListener('change', listener);
  };
  const current = () => selection.activeConversation;
  const subscribeSelection = (listener: () => void) => ctx.on('selection/changed', listener);
  function updateDraft(id: string, key: string, change: Partial<Draft>) {
    if (current() !== id) return;
    const answers = drafts.get(id);
    const prior = answers?.get(key);
    if (!prior) return;
    drafts.set(id, new Map(answers).set(key, { ...prior, ...change }));
    publishDraft();
  }
  function reconcile() {
    const snapshot = store.get();
    if (!snapshot || current() !== snapshot.id) return;
    const answers = new Map(drafts.get(snapshot.id));
    let count = 0;
    for (const batch of snapshot.batches) {
      const key = toolRecordId(batch.runId, batch.callId);
      if (batch.state === 'answered' || batch.state === 'closed') {
        answers.delete(key);
        continue;
      }
      count++;
      if (!answers.has(key))
        answers.set(key, { page: 0, answers: batch.questions.map(() => undefined), open: count === 1 });
    }
    if (answers.size) drafts.set(snapshot.id, answers);
    else drafts.delete(snapshot.id);
    publishDraft();
  }
  store.subscribe(reconcile, signal);
  reconcile();

  ctx.miniSlots.register(
    'conversation.composer-header',
    function Questions({ signal }) {
      const active = useSyncExternalStore(subscribeSelection, current);
      const snapshot = useSyncExternalStore(store.subscribe, store.get);
      const answers = useSyncExternalStore(subscribeDrafts, () => (active ? drafts.get(active) : undefined));
      if (!snapshot || snapshot.id !== active) return null;
      const { id, batches, blocked, time, received } = snapshot;
      if (!answers?.size) return null;
      return (
        <div className="ui-stack">
          {batches.map((batch) => {
            const { runId, callId } = batch;
            const key = toolRecordId(runId, callId);
            const draft = answers.get(key);
            if (!draft) return null;
            return (
              <QuestionPane
                key={key}
                id={paneId(key)}
                batch={batch}
                draft={draft}
                time={time}
                received={received}
                blocked={blocked}
                signal={signal}
                update={(change) => {
                  if (!signal.aborted) updateDraft(id, key, change);
                }}
                submit={(answers) =>
                  browserRequest<void>(ctx, path(id), payload('POST', { runId, callId, answers }))
                }
              />
            );
          })}
        </div>
      );
    },
    { key: 'questions' },
  );
  ctx.miniMessages.registerRecord(
    toolRecordOwner,
    toolName,
    toolCard({
      input: () => null,
      output: (tool, { record, sessionId, signal }) => (
        <QuestionResult tool={tool} id={record.id} sessionId={sessionId} signal={signal} />
      ),
      status: (tool, { record, sessionId }) => (
        <QuestionStatus id={record.id} sessionId={sessionId} running={tool.state === 'running'} />
      ),
    }),
  );

  function readBatch(id: string, sessionId: string) {
    const snapshot = store.get();
    return snapshot?.id === sessionId
      ? snapshot.batches.find(({ runId, callId }) => toolRecordId(runId, callId) === id)
      : undefined;
  }
  function QuestionStatus({ id, sessionId, running }: { id: string; sessionId: string; running: boolean }) {
    const batch = useSyncExternalStore(store.subscribe, () => readBatch(id, sessionId));
    return questionStatus[batch?.state ?? (running ? 'waiting' : 'closed')];
  }
  function QuestionResult({
    tool,
    id,
    sessionId,
    signal,
  }: {
    tool: ToolView;
    id: string;
    sessionId: string;
    signal: AbortSignal;
  }) {
    const batch = useSyncExternalStore(store.subscribe, () => readBatch(id, sessionId));
    let text: string | undefined;
    if (batch?.state === 'answered') text = batch.reply;
    else if (batch) text = batch.questions.map(({ text }) => text).join('\n\n');
    else text = tool.content?.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    return (
      <div>
        <div className="question-reply" hidden={!text}>
          {text}
        </div>
        {(batch?.state === 'waiting' || batch?.state === 'pending') && (
          <Button
            onClick={() => {
              if (signal.aborted) return;
              const pane = document.getElementById(paneId(id)) as HTMLDetailsElement | null;
              if (!pane) return;
              updateDraft(sessionId, id, { open: true });
              pane.scrollIntoView({ block: 'nearest' });
              pane.querySelector('summary')?.focus({ preventScroll: true });
            }}
          >
            Open questions
          </Button>
        )}
      </div>
    );
  }
}

export default {
  inject: ['miniSelection', 'miniSessions', 'miniProjections', 'miniSlots', 'miniMessages'],
  apply: setup,
};
