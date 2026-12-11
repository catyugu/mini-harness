import './style.css';
import { Button, ConfigurationForm, Field } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import type { ComposerViewProps } from '@mini-harness/client-conversation/browser/composer-api';
import type {} from '@mini-harness/client-conversation/browser/session-data';
import type { ToolViewProps } from '@mini-harness/client-conversation/browser/tool-view';
import { useId } from 'react';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { SlotProps, SlotViewProps, ViewScope } from '@mini-harness/ui-slots/browser/api';
import { toolRecordId } from '@mini-harness/conversation/tool-record';
import type {} from '@mini-harness/client-settings/browser/api';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { questionEndpoints } from '@mini-harness/questions/endpoints';
import { ConfigSchema } from '@mini-harness/questions/config';
import type { Answer } from '@mini-harness/questions/schema';
import { en, zh } from './locale.ts';
import { clientConfig } from '@mini-harness/ui-runtime/config';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import { toolName, waitSeconds } from '@mini-harness/questions/questions';
import { QuestionPane, type Draft } from './pane.tsx';

function registerSettings(ctx: Context) {
  const configuration = clientConfig(ctx, ConfigSchema);
  const View = ctx.miniSlots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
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
              <Field label={t('waitSeconds')}>
                <input
                  name="waitSeconds"
                  type="number"
                  min={waitSeconds.minimum}
                  max={waitSeconds.maximum}
                  required
                  defaultValue={config.waitSeconds}
                />
              </Field>
            </>
          )}
        </ConfigurationForm>
      );
    },
    'questions',
  );
  ctx.miniSlots.register('plugins.row.config', View, { key: configuration.id });
}

function setup(ctx: Context) {
  ctx.locale.register('questions', { en, zh });
  const { miniSlots: slots } = ctx;
  const signal = ctx.fiber.signal;
  const drafts = new Map<string, Map<string, Draft>>();
  const { subscribe, notify } = createNotifier(signal, (error) => ctx.logger.error(error));
  async function load(id: string, signal: AbortSignal) {
    const snapshot = await remoteCall(ctx, questionEndpoints.read, { id }, signal);
    const answers = new Map(drafts.get(id));
    let count = 0;
    for (const batch of snapshot.batches) {
      const key = toolRecordId(batch.runId, batch.callId);
      if (batch.state === 'answered' || batch.state === 'closed') {
        answers.delete(key);
        continue;
      }
      if (!answers.has(key))
        answers.set(key, { page: 0, answers: batch.questions.map(() => undefined), open: count === 0 });
      count++;
    }
    if (answers.size) drafts.set(id, answers);
    else drafts.delete(id);
    notify();
    return { ...snapshot, id, received: performance.now() };
  }
  type Questions = Awaited<ReturnType<typeof load>>;
  const resources = createResourceProvider({ key: (id: string) => id, load }, ctx.fiber, (error) =>
    ctx.logger.error(error),
  );
  ctx.effect(() =>
    ctx.miniSessions.subscribe(() => {
      for (const id of drafts.keys()) if (!ctx.miniSessions.find(id)) drafts.delete(id);
    }),
  );
  ctx.miniProjections.register('questions', {
    sync(_revision, reconnect, id) {
      return resources.invalidate((key) => reconnect || !id || key === id);
    },
  });
  ctx.inject(['miniConfig'], registerSettings);
  function source(scope: ViewScope, signal: AbortSignal) {
    const resource = scope.kind === 'session' ? resources.acquire(scope.sessionId, signal) : undefined;
    return {
      getSnapshot: () => resource?.getSnapshot().data,
      subscribe: (listener: () => void) => resource?.subscribe(listener) ?? (() => {}),
    };
  }
  function updateDraft(id: string, key: string, change: Partial<Draft>) {
    const answers = drafts.get(id),
      prior = answers?.get(key);
    if (!prior) return;
    drafts.set(id, new Map(answers).set(key, { ...prior, ...change }));
    notify();
  }
  slots.register(
    'conversation.composer',
    slots.bind(
      (owner: Observable<ComposerViewProps & { matched: Questions }>, signal) => {
        const id = owner.getSnapshot().matched.id;
        return {
          hooks: { answers: { getSnapshot: () => drafts.get(id), subscribe } },
          actions: slots.outlet('conversation.plan-review.actions'),
          bar: slots.outlet('conversation.composer.bar'),
          updateDraft,
          answer: async (runId: string, callId: string, answers: Answer[]) => {
            await remoteCall(ctx, questionEndpoints.answer, { id, runId, callId, answers }, signal);
          },
        };
      },
      ({ matched, workspaceId, useAnswers, actions, bar, updateDraft, answer, signal, t, formatError }) => {
        const answers = useAnswers((value) => value);
        const prefix = useId();
        const { id, batches, blocked, time, received } = matched;
        return (
          <>
            <div className="ui-pane-list">
              {batches.map((batch) => {
                const key = toolRecordId(batch.runId, batch.callId),
                  draft = answers?.get(key);
                return (
                  draft && (
                    <QuestionPane
                      key={key}
                      id={prefix + '-' + key}
                      recordId={key}
                      batch={batch}
                      draft={draft}
                      time={time}
                      received={received}
                      blocked={blocked}
                      signal={signal}
                      actions={actions}
                      t={t}
                      formatError={formatError}
                      update={(change) => {
                        if (!signal.aborted) updateDraft(id, key, change);
                      }}
                      submit={(answers) => answer(batch.runId, batch.callId, answers)}
                    />
                  )
                );
              })}
            </div>
            {!batches.some(({ state }) => state === 'waiting') && (
              <Slot outlet={bar} owner={{ workspaceId }} />
            )}
          </>
        );
      },
      'questions',
    ),
    {
      id: 'questions',
      priority: 10,
      source,
      select(_owner, snapshot) {
        return snapshot?.batches.some(({ state }) => state === 'waiting' || state === 'pending')
          ? snapshot
          : undefined;
      },
      children: {
        'conversation.plan-review.actions': { kind: 'list', scope: 'session' },
        'conversation.composer.bar': { kind: 'single', scope: 'session-maybe' },
      },
    },
  );
  slots.register(
    'conversation.plan-review.actions',
    slots.bind(
      (_owner: Observable<SlotProps<'conversation.plan-review.actions'>>) => ({}),
      ({ batch, answers, disabled, complete, answer, t }) => (
        <>
          <Button
            variant="quiet"
            disabled={disabled}
            onClick={() => void answer(batch.questions.map(() => null))}
          >
            {t('skipAll')}
          </Button>
          <Button
            disabled={disabled}
            onClick={() => void answer(batch.questions.map(({ recommended }) => ({ options: recommended })))}
          >
            {t('useRecommended')}
          </Button>
          <Button
            variant="primary"
            disabled={disabled || !complete}
            onClick={() => {
              if (answers.every((value) => value !== undefined)) void answer(answers);
            }}
          >
            {t('submit')}
          </Button>
        </>
      ),
      'questions',
    ),
    { id: 'answers' },
  );
  const Status = slots.bind(
    (owner: Observable<ToolViewProps>, signal) => ({
      hooks: { questions: source(owner.getSnapshot().scope, signal) },
    }),
    ({ tool, record, useQuestions, t }) => {
      const batch = useQuestions((snapshot) =>
        snapshot?.batches.find(({ runId, callId }) => toolRecordId(runId, callId) === record.id),
      );
      return <>{t(batch?.state ?? (tool.state === 'running' ? 'waiting' : 'closed'))}</>;
    },
    'questions',
  );
  const Output = slots.bind(
    (owner: Observable<ToolViewProps>, signal) => ({
      hooks: { questions: source(owner.getSnapshot().scope, signal) },
      updateDraft,
    }),
    ({ tool, record, sessionId, signal, useQuestions, updateDraft, t }) => {
      const batch = useQuestions((snapshot) =>
        snapshot?.batches.find(({ runId, callId }) => toolRecordId(runId, callId) === record.id),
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
              onClick={({ currentTarget }) => {
                if (signal.aborted) return;
                updateDraft(sessionId, record.id, { open: true });
                const pane = currentTarget
                  .closest('.conversation')
                  ?.querySelector<HTMLElement>('[data-question-record="' + CSS.escape(record.id) + '"]');
                pane?.scrollIntoView({ block: 'nearest' });
                pane?.querySelector('summary')?.focus({ preventScroll: true });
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
  slots.register(
    'tool.call.toolview',
    slots.factory('tool.call.card', { input: () => null, output: Output, status: Status }),
    { key: toolName, metadata: { title: { en: 'Ask user', zh: '询问用户' } } },
  );
}

export default { inject: ['miniSessions', 'miniProjections', 'miniSlots', 'locale'], apply: setup };
