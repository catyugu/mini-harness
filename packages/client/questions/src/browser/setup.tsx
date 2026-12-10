import './style.css';
import { Button, ConfigurationForm } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import type {} from '@mini-harness/client-conversation/browser/composer-api';
import type {} from '@mini-harness/client-conversation/browser/session-data';
import type {} from '@mini-harness/client-conversation/browser/selection';
import type { ToolView } from '@mini-harness/client-conversation/browser/tool-presentation';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { toolRecordId, toolRecordOwner } from '@mini-harness/conversation-execution/tool-record';
import type {} from '@mini-harness/client-settings/browser/api';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { questionEndpoints } from '@mini-harness/questions/endpoints';
import { ConfigSchema } from '@mini-harness/questions/config';
import type { Answer } from '@mini-harness/questions/schema';
import { en, zh } from './locale.ts';
import { clientConfig } from '@mini-harness/ui-runtime/config';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { toolName, waitSeconds } from '@mini-harness/questions/questions';
import { QuestionPane, type Draft } from './pane.tsx';

function registerSettings(ctx: Context) {
  const configuration = clientConfig(ctx, ConfigSchema);
  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: { config: configuration },
      save: configuration.save,
      restore: configuration.restore,
    }),
    function QuestionConfiguration({ signal, useConfig, save, restore, t, formatError }) {
      const state = useConfig((value) => value);
      return (
        <ConfigurationForm
          formatError={formatError}
          snapshot={state}
          signal={signal}
          disabled={!state.editable}
          reason={state.reason}
          restore={restore}
          labels={{ save: t('saveConfiguration'), saved: t('saved'), restore: t('restore') }}
          save={(data, version) => save({ waitSeconds: Number(data.get('waitSeconds')) }, version)}
        >
          {(config) => (
            <>
              <label className="ui-field">
                <span>{t('waitSeconds')}</span>
                <input
                  name="waitSeconds"
                  type="number"
                  min={waitSeconds.minimum}
                  max={waitSeconds.maximum}
                  required
                  defaultValue={config.waitSeconds}
                />
              </label>
            </>
          )}
        </ConfigurationForm>
      );
    },
    'questions',
  );
  ctx.miniSlots.register('settings.plugin', View, { key: configuration.id });
}

async function setup(ctx: Context) {
  ctx.locale.register('questions', { en, zh });
  const { miniSelection: selection } = ctx;
  const signal = ctx.fiber.signal;
  const store = new RemoteStore(async () => {
    const id = selection.activeConversation;
    if (!id) return null;
    const visit = selection.signal;
    try {
      const snapshot = await remoteCall(ctx, questionEndpoints.read, { id }, visit);
      return { ...snapshot, id, received: performance.now() };
    } catch (error) {
      if (visit.aborted) return null;
      throw error;
    }
  });
  const refresh = () => void store.refresh().catch((error) => ctx.emit('conversation/feedback', error));
  const drafts = new Map<string, Map<string, Draft>>();
  ctx.on('selection/changed', refresh);
  ctx.effect(() =>
    ctx.miniSessions.subscribe(() => {
      for (const id of drafts.keys()) if (!ctx.miniSessions.find(id)) drafts.delete(id);
    }),
  );

  ctx.miniProjections.register('questions', {
    sync(_revision, _reconnect, id) {
      if (!id || id === selection.activeConversation) return store.refresh();
    },
  });
  ctx.inject(['miniConfig'], registerSettings);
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
  function updateDraft(id: string, key: string, change: Partial<Draft>) {
    if (current() !== id) return;
    const answers = drafts.get(id);
    const prior = answers?.get(key);
    if (!prior) return;
    drafts.set(id, new Map(answers).set(key, { ...prior, ...change }));
    publishDraft();
  }
  function reconcile() {
    const snapshot = store.getSnapshot();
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

  const questions = {
    getSnapshot: store.getSnapshot,
    subscribe: (listener: () => void) => store.subscribe(listener),
  };
  const answers = {
    getSnapshot: () => {
      const id = current();
      return id ? drafts.get(id) : undefined;
    },
    subscribe: subscribeDrafts,
  };
  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: { selection, questions, answers },
      updateDraft,
      answer: async (id: string, runId: string, callId: string, answers: Answer[], signal: AbortSignal) => {
        await remoteCall(ctx, questionEndpoints.answer, { id, runId, callId, answers }, signal);
      },
    }),
    function Questions({
      signal,
      useSelection,
      useQuestions,
      useAnswers,
      updateDraft,
      answer,
      t,
      formatError,
    }) {
      const active = useSelection((value) => value.sessionId);
      const snapshot = useQuestions((value) => value);
      const answers = useAnswers((value) => value);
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
                t={t}
                formatError={formatError}
                update={(change) => {
                  if (!signal.aborted) updateDraft(id, key, change);
                }}
                submit={(answers) => answer(id, runId, callId, answers, signal)}
              />
            );
          })}
        </div>
      );
    },
    'questions',
  );
  ctx.miniSlots.register('conversation.composer-header', View, { key: 'questions' });
  const QuestionStatus = ctx.miniSlots.bind(
    (_owner: SlotViewProps & { id: string; sessionId: string; running: boolean }) => ({
      hooks: { questions },
    }),
    function QuestionStatus({ id, sessionId, running, useQuestions, t }) {
      const batch = useQuestions((snapshot) =>
        snapshot?.id === sessionId
          ? snapshot.batches.find(({ runId, callId }) => toolRecordId(runId, callId) === id)
          : undefined,
      );
      return t(batch?.state ?? (running ? 'waiting' : 'closed'));
    },
    'questions',
  );
  const QuestionResult = ctx.miniSlots.bind(
    (_owner: SlotViewProps & { tool: ToolView; id: string; sessionId: string }) => ({
      hooks: { questions },
      updateDraft,
    }),
    function QuestionResult({ tool, id, sessionId, signal, useQuestions, updateDraft, t }) {
      const batch = useQuestions((snapshot) =>
        snapshot?.id === sessionId
          ? snapshot.batches.find(({ runId, callId }) => toolRecordId(runId, callId) === id)
          : undefined,
      );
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
              {t('openQuestions')}
            </Button>
          )}
        </div>
      );
    },
    'questions',
  );
  ctx.miniSlots.register(
    'conversation.record',
    ctx.miniToolPresentation.renderer({
      input: () => null,
      output: (tool, { record, sessionId, signal }) => (
        <QuestionResult tool={tool} id={record.id} sessionId={sessionId} signal={signal} />
      ),
      status: (tool, { record, sessionId, signal }) => (
        <QuestionStatus
          id={record.id}
          sessionId={sessionId}
          running={tool.state === 'running'}
          signal={signal}
        />
      ),
    }),
    { key: toolRecordOwner + ':' + toolName },
  );
}

export default {
  inject: ['miniSelection', 'miniSessions', 'miniProjections', 'miniSlots', 'miniToolPresentation', 'locale'],
  apply: setup,
};
