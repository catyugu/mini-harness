import css from './browser/style.module.css';
import { Button, ConfigField, SettingsForm } from '@mini-harness/ui-primitives';
import type { Context } from '@mini-harness/cordis';
import type { ClientSessions } from '@mini-harness/client-sessions/client';
import { ToolCard, toolView } from '@mini-harness/tool-presentation/frontend/browser';
import { toolRecordId } from '@mini-harness/tool-presentation/shared';
import type {} from '@mini-harness/settings/client';
import {
  questionRemote,
  ConfigSchema,
  toolName,
  waitSeconds,
  type Answer,
  type QuestionBatch,
} from './shared.ts';
import { en, zh } from './browser/locale.ts';
import {
  clientConfig,
  SettingsFormModel,
  settingsNumberField,
} from '@mini-harness/plugin-configuration/client';
import { createResourceProvider } from '@mini-harness/ui-runtime';
import { createNotifier } from '@mini-harness/ui-runtime';
import { QuestionPane, type Draft } from './browser/pane.tsx';

function registerSettings(ctx: Context) {
  const configuration = clientConfig(ctx, ConfigSchema);
  const form = new SettingsFormModel(configuration, [settingsNumberField('waitSeconds')], ctx.fiber.signal);
  ctx.miniSlots.inject('settings.plugin', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.plugin',
        key: configuration.id,
        locale: 'questions',
        store: form,
      },
      function QuestionConfiguration({ useStore, actions, t, formatError }) {
        const state = useStore((value) => value);
        const field = state.fields.waitSeconds;
        return (
          <SettingsForm
            state={state}
            onSave={actions.save}
            onRestore={actions.restore}
            onDiscard={actions.discard}
            formatError={formatError}
            labels={{ save: t('saveConfiguration'), saved: t('saved'), restore: t('restore') }}
          >
            <ConfigField
              label={t('waitSeconds')}
              name="waitSeconds"
              type="number"
              min={waitSeconds.minimum}
              max={waitSeconds.maximum}
              value={field.text}
              overridden={field.overridden}
              invalid={field.invalid}
              resetLabel={t('restore')}
              onReset={() => actions.resetField('waitSeconds')}
              onChange={(value) => actions.edit('waitSeconds', value)}
            />
          </SettingsForm>
        );
      },
    ),
  );
}

function setup(ctx: Context) {
  ctx.locale.register('questions', { en, zh });
  ctx.inject(['miniConfig'], registerSettings);
  ctx.inject({ 'remote.questions': questionRemote }, setupQuestions);
}

function setupQuestions(ctx: Context) {
  const questions = ctx['remote.questions'];
  const signal = ctx.fiber.signal;
  const drafts = new Map<string, Map<string, Draft>>();
  const { subscribe: subscribeDrafts, notify: publishDraft } = createNotifier(signal, (error) =>
    ctx.logger.error(error),
  );
  function reconcile(id: string, batches: readonly QuestionBatch[]) {
    const answers = new Map(drafts.get(id));
    let count = 0;
    for (const batch of batches) {
      const key = toolRecordId(batch.runId, batch.callId);
      if (batch.state === 'answered' || batch.state === 'closed') {
        answers.delete(key);
        continue;
      }
      count++;
      if (!answers.has(key))
        answers.set(key, { page: 0, answers: batch.questions.map(() => undefined), open: count === 1 });
    }
    if (answers.size) drafts.set(id, answers);
    else drafts.delete(id);
    publishDraft();
  }
  const resources = createResourceProvider(
    {
      key: (id: string) => id,
      async load(id, signal) {
        const snapshot = await questions.read({ id }, signal);
        signal.throwIfAborted();
        reconcile(id, snapshot.batches);
        return { ...snapshot, id, received: performance.now() };
      },
    },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );
  const sessions: ClientSessions = ctx.miniSessions;
  ctx.effect(() =>
    sessions.subscribe(() => {
      for (const id of drafts.keys()) if (!sessions.find(id)) drafts.delete(id);
    }),
  );

  ctx.miniProjections.register('questions', {
    sync(_revision, reconnect, id) {
      return resources.invalidate((key) => reconnect || !id || key === id);
    },
  });

  const paneId = (recordId: string) => 'question-pane-' + encodeURIComponent(recordId);
  function updateDraft(id: string, key: string, change: Partial<Draft>) {
    const answers = drafts.get(id);
    const prior = answers?.get(key);
    if (!prior) return;
    drafts.set(id, new Map(answers).set(key, { ...prior, ...change }));
    publishDraft();
  }
  ctx.miniSlots.inject('conversation.composer-header', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.composer-header',
        id: 'questions',
        inject: (sessionId) => ({
          hooks: {
            questions: resources.source(sessionId),
            answers: {
              getSnapshot: () => (sessionId ? drafts.get(sessionId) : undefined),
              subscribe: subscribeDrafts,
            },
          },
          updateDraft,
          answer: async (
            id: string,
            runId: string,
            callId: string,
            answers: Answer[],
            signal: AbortSignal,
          ) => {
            await questions.answer({ id, runId, callId, answers }, signal);
          },
        }),
        locale: 'questions',
      },
      function Questions({ signal, useQuestions, useAnswers, updateDraft, answer, t, formatError }) {
        const snapshot = useQuestions((value) => value.data);
        const answers = useAnswers((value) => value);
        if (!snapshot) return null;
        const { id, batches, blocked, time, received } = snapshot;
        if (!answers?.size) return null;
        return (
          <>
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
          </>
        );
      },
    ),
  );
  ctx.miniSlots.inject('conversation.tool-view', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.tool-view',
        key: toolName,
        locale: 'questions',
        inject: (sessionId) => ({ hooks: { questions: resources.source(sessionId) }, updateDraft }),
      },
      function QuestionRecord(props) {
        const {
          record: { id },
          scopeId: sessionId,
          signal,
          useQuestions,
          updateDraft,
          t,
        } = props;
        const tool = toolView(props);
        const batch = useQuestions((snapshot) =>
          snapshot.data?.batches.find(({ runId, callId }) => toolRecordId(runId, callId) === id),
        );
        let reply: string | undefined;
        if (batch?.state === 'answered') reply = batch.reply;
        else if (batch) reply = batch.questions.map(({ text }) => text).join('\n\n');
        else reply = tool.content?.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
        return (
          <ToolCard
            {...props}
            input={null}
            preview={
              batch?.questions[0]?.text ??
              (() => {
                const args = tool.arguments as Record<string, unknown> | undefined;
                const first = Array.isArray(args?.questions) ? args.questions[0] : undefined;
                return typeof first?.text === 'string' ? first.text : undefined;
              })()
            }
            status={t(batch?.state ?? (tool.state === 'running' ? 'waiting' : 'closed'))}
          >
            <div className={css['question-reply']!} hidden={!reply}>
              {reply}
            </div>
            {(batch?.state === 'waiting' || batch?.state === 'pending') && (
              <Button
                onClick={() => {
                  if (signal.aborted) return;
                  const pane = document.getElementById(paneId(id));
                  if (!pane) return;
                  updateDraft(sessionId, id, { open: true });
                  pane.scrollIntoView({ block: 'nearest' });
                  pane.querySelector<HTMLElement>('[data-disclosure-row]')?.focus({ preventScroll: true });
                }}
              >
                {t('openQuestions')}
              </Button>
            )}
          </ToolCard>
        );
      },
    ),
  );
}

export default {
  inject: ['miniSessions', 'miniProjections', 'miniSlots', 'locale'],
  apply: setup,
};
