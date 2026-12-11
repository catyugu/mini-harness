import { useEffect, useRef, useState } from 'react';
import { Button, Icon, IconButton, Field, DisclosureRow } from '@mini-harness/ui-components';
import { type QuestionBatch, callKey, maxCustomLength } from '@mini-harness/questions/questions';
import type { Answer } from '@mini-harness/questions/schema';

import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { SlotOutlet, SlotProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.plan-review.actions': {
      kind: 'list';
      scope: 'session';
      props: {
        batch: QuestionBatch;
        answers: (Answer | undefined)[];
        disabled: boolean;
        complete: boolean;
        answer(values: Answer[]): Promise<void>;
      };
    };
  }
}

export interface Draft {
  page: number;
  answers: (Answer | undefined)[];
  open: boolean;
}

function Deadline({
  deadline,
  time,
  received,
  t,
}: {
  deadline: number;
  time: number;
  received: number;
  t: TranslateNS<'questions'>;
}) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!deadline) return;
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, [deadline]);
  const remaining = Math.max(0, Math.ceil((deadline - time - Math.max(0, now - received)) / 1000));
  return (
    <span className="ui-meta ui-fixed" role="timer" hidden={!remaining}>
      {remaining > 0 && t('secondsLeft', { seconds: remaining })}
    </span>
  );
}

function QuestionPage({
  batch,
  index,
  answer,
  setAnswer,
  t,
}: {
  batch: QuestionBatch;
  index: number;
  answer: Answer | undefined;
  setAnswer(value: Answer | undefined): void;
  t: TranslateNS<'questions'>;
}) {
  const question = batch.questions[index];
  if (!question) throw new Error('Invalid question page');
  const { text, selection, options, recommended } = question;
  const single = selection === 'single';
  const custom = answer?.custom;
  const customOpen = custom !== undefined;
  const input = useRef<HTMLInputElement>(null);
  const instruction = t(single ? 'selectOne' : 'selectMany');
  return (
    <fieldset className="question-page ui-stack">
      <legend>{text}</legend>
      <span className="ui-meta">{answer === null ? t('skipped') : instruction}</span>
      {answer !== null && (
        <>
          <div className="question-options ui-stack">
            {options.map(({ label, description }, index) => (
              <label className="ui-list-row" key={index}>
                <input
                  className="ui-fixed"
                  type={single ? 'radio' : 'checkbox'}
                  name={callKey(batch)}
                  value={index}
                  checked={answer?.options.includes(index) ?? false}
                  onChange={({ currentTarget }) => {
                    const selected = single ? [] : (answer?.options ?? []).filter((value) => value !== index);
                    if (currentTarget.checked) selected.push(index);
                    const text = single && customOpen ? '' : custom;
                    if (selected.length || customOpen)
                      setAnswer({ options: selected, ...(text === undefined ? {} : { custom: text }) });
                    else setAnswer(undefined);
                  }}
                />
                <span className="ui-fill">
                  <span className="ui-row ui-wrap">
                    <span>{label}</span>
                    {recommended.includes(index) && <small className="ui-meta">{t('recommended')}</small>}
                  </span>
                  {description && <small className="ui-meta">{description}</small>}
                </span>
              </label>
            ))}
          </div>
          <Button
            variant="quiet"
            hidden={customOpen}
            onClick={() => {
              setAnswer({ options: answer?.options ?? [], custom: '' });
              requestAnimationFrame(() => input.current?.focus());
            }}
          >
            <Icon name="plus" />
            {t('addCustom')}
          </Button>
          <div hidden={!customOpen}>
            <Field label={t('customAnswer')}>
              <input
                ref={input}
                type="text"
                maxLength={maxCustomLength}
                value={custom ?? ''}
                onChange={({ currentTarget }) => {
                  const text = currentTarget.value;
                  const selected = single && text.trim() ? [] : (answer?.options ?? []);
                  setAnswer({ options: selected, custom: text });
                }}
              />
            </Field>
          </div>
        </>
      )}
    </fieldset>
  );
}

export function QuestionPane({
  id,
  recordId,
  actions,
  batch,
  draft,
  time,
  received,
  blocked,
  signal,
  update,
  submit,
  t,
  formatError,
}: {
  id: string;
  recordId: string;
  actions: SlotOutlet<
    SlotProps<'conversation.plan-review.actions'>,
    undefined,
    'conversation.plan-review.actions'
  >;
  batch: QuestionBatch;
  draft: Draft;
  time: number;
  received: number;
  blocked: boolean;
  signal: AbortSignal;
  update(change: Partial<Draft>): void;
  submit(answers: Answer[]): Promise<void>;
  formatError(error: unknown): string;
  t: TranslateNS<'questions'>;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<unknown>();
  const { questions, state } = batch;
  const { page, answers, open } = draft;
  const current = answers[page];
  const single = questions.length === 1;
  const disabled = sending || blocked;
  const complete = answers.every(
    (value) => value === null || Boolean(value && (value.options.length || value.custom?.trim())),
  );
  const title = t(state === 'waiting' ? 'waitingTitle' : 'pendingTitle', { count: questions.length });
  function setAnswer(value: Answer | undefined) {
    const next = [...answers];
    next[page] = value;
    update({ answers: next });
  }
  async function answer(values: Answer[]) {
    if (signal.aborted || disabled) return;
    setSending(true);
    setError(undefined);
    try {
      await submit(values);
    } catch (failure) {
      if (!signal.aborted) setError(failure);
    } finally {
      if (!signal.aborted) setSending(false);
    }
  }
  return (
    <DisclosureRow
      id={id}
      data-question-record={recordId}
      className="ui-card ui-disclosure ui-pane"
      open={open}
      onToggle={({ currentTarget }) => {
        if (!signal.aborted && currentTarget.open !== open) update({ open: currentTarget.open });
      }}
      title={
        <span className="ui-row ui-fill">
          <strong className="ui-fill">{title}</strong>
          <Deadline
            deadline={state === 'waiting' ? batch.deadline : 0}
            time={time}
            received={received}
            t={t}
          />
        </span>
      }
    >
      <div className="ui-stack">
        <span className="ui-meta" role="status" hidden={!blocked}>
          {t('blocked')}
        </span>
        <QuestionPage
          key={page + ':' + (current === null)}
          batch={batch}
          index={page}
          answer={current}
          setAnswer={setAnswer}
          t={t}
        />
        <p className="hint" role="alert">
          {error ? formatError(error) : null}
        </p>
        <footer className="question-footer ui-row ui-wrap">
          <div className="ui-row ui-wrap">
            <div className="question-navigation ui-row" hidden={single}>
              <IconButton
                name={{ path: 'm15 5-7 7 7 7' }}
                label={t('previousQuestion')}
                data-size="compact"
                disabled={page === 0}
                onClick={() => update({ page: page - 1 })}
              />
              <span className="ui-meta">{t('page', { page: page + 1, count: questions.length })}</span>
              <IconButton
                name="chevron"
                label={t('nextQuestion')}
                data-size="compact"
                disabled={page === questions.length - 1}
                onClick={() => update({ page: page + 1 })}
              />
            </div>
            <Button variant="quiet" onClick={() => setAnswer(current === null ? undefined : null)}>
              {t(current === null ? 'undoSkip' : 'skipQuestion')}
            </Button>
          </div>
          <div className="ui-actions">
            <Slot outlet={actions} owner={{ batch, answers, disabled, complete, answer }} />{' '}
          </div>
        </footer>
      </div>
    </DisclosureRow>
  );
}
