import css from './style.module.css';
import { useEffect, useRef, useState } from 'react';
import { Input, Button, DisclosureRow, Icon } from '@mini-harness/ui-primitives';
import { type QuestionBatch, callKey, maxCustomLength } from '@mini-harness/questions/questions';
import type { Answer } from '@mini-harness/questions/schema';

import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';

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
    <span role="timer" hidden={!remaining}>
      {remaining > 0 && t('secondsLeft', { seconds: remaining })}
    </span>
  );
}

function QuestionPage({
  batch,
  index: page,
  answer,
  setAnswer,
  t,
}: {
  batch: QuestionBatch;
  index: number;
  answer: Answer | undefined;
  setAnswer(value: Answer | undefined, nextPage?: number): void;
  t: TranslateNS<'questions'>;
}) {
  const question = batch.questions[page];
  if (!question) throw new Error('Invalid question page');
  const { text, selection, options, recommended } = question;
  const single = selection === 'single';
  const custom = answer?.custom;
  const customOpen = custom !== undefined;
  const input = useRef<HTMLInputElement>(null);
  const instruction = t(single ? 'selectOne' : 'selectMany');
  return (
    <fieldset className={css['question-page']!}>
      <legend>{text}</legend>
      <span>{answer === null ? t('skipped') : instruction}</span>
      {answer !== null && (
        <>
          <div className={css['question-options']!}>
            {options.map(({ label, description }, index) => (
              <label className={css.option!} key={index}>
                <input
                  type={single ? 'radio' : 'checkbox'}
                  name={callKey(batch)}
                  value={index}
                  checked={answer?.options.includes(index) ?? false}
                  onChange={({ currentTarget }) => {
                    const selected = single ? [] : (answer?.options ?? []).filter((value) => value !== index);
                    if (currentTarget.checked) selected.push(index);
                    const text = single && customOpen ? '' : custom;
                    if (selected.length || customOpen)
                      setAnswer(
                        { options: selected, ...(text === undefined ? {} : { custom: text }) },
                        single ? page + 1 : page,
                      );
                    else setAnswer(undefined);
                  }}
                />
                <span>
                  <span>
                    <span>{label}</span>
                    {recommended.includes(index) && <small>{t('recommended')}</small>}
                  </span>
                  {description && <small>{description}</small>}
                </span>
              </label>
            ))}
          </div>
          <Button
            variant="ghost"
            hidden={customOpen}
            onClick={() => {
              setAnswer({ options: answer?.options ?? [], custom: '' });
              requestAnimationFrame(() => input.current?.focus());
            }}
          >
            <Icon name="plus" />
            {t('addCustom')}
          </Button>
          <label hidden={!customOpen}>
            <span>{t('customAnswer')}</span>
            <Input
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
          </label>
        </>
      )}
    </fieldset>
  );
}

export function QuestionPane({
  id,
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
  function setAnswer(value: Answer | undefined, nextPage = page) {
    const next = [...answers];
    next[page] = value;
    update({ answers: next, page: Math.min(nextPage, questions.length - 1) });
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
      className={css.pane!}
      bodyClassName={css.body!}
      title={title}
      open={open}
      onToggle={() => {
        if (!signal.aborted) update({ open: !open });
      }}
      headerAccessory={
        <Deadline deadline={state === 'waiting' ? batch.deadline : 0} time={time} received={received} t={t} />
      }
    >
      <span role="status" hidden={!blocked}>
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
      <p role="alert">{error ? formatError(error) : null}</p>
      <footer className={css['question-footer']!}>
        <div>
          <div className={css['question-navigation']!} hidden={single}>
            <Button
              icon={{ path: 'm15 5-7 7 7 7' }}
              label={t('previousQuestion')}
              size="sm"
              disabled={page === 0}
              onClick={() => update({ page: page - 1 })}
            />
            <span>{t('page', { page: page + 1, count: questions.length })}</span>
            <Button
              icon="chevron"
              label={t('nextQuestion')}
              size="sm"
              disabled={page === questions.length - 1}
              onClick={() => update({ page: page + 1 })}
            />
          </div>
          <Button
            variant="ghost"
            onClick={() => (current === null ? setAnswer(undefined) : setAnswer(null, page + 1))}
          >
            {t(current === null ? 'undoSkip' : 'skipQuestion')}
          </Button>
        </div>
        <div>
          <Button variant="ghost" disabled={disabled} onClick={() => void answer(questions.map(() => null))}>
            {t('skipAll')}
          </Button>
          <Button
            disabled={disabled}
            onClick={() => void answer(questions.map(({ recommended }) => ({ options: recommended })))}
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
        </div>
      </footer>
    </DisclosureRow>
  );
}
