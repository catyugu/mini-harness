import { useEffect, useRef, useState } from 'react';
import { Button, Icon, IconButton } from '@mini-harness/ui-components';
import { type QuestionBatch, callKey, maxCustomLength } from '../shared/questions.ts';
import type { Answer, Question } from '../shared/schema.ts';

export const questionStatus: Record<QuestionBatch['state'], string> = {
  waiting: 'Awaiting an answer',
  pending: 'Pending',
  queued: 'Answer queued',
  answered: 'Answered',
  closed: 'Closed',
};

export interface Draft {
  page: number;
  answers: (Answer | undefined)[];
  open: boolean;
}

function Deadline({ deadline, time, received }: { deadline: number; time: number; received: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!deadline) return;
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, [deadline]);
  const remaining = Math.max(0, Math.ceil((deadline - time - Math.max(0, now - received)) / 1000));
  return (
    <span className="ui-meta ui-fixed" role="timer" hidden={!remaining}>
      {remaining > 0 && remaining + ' s left'}
    </span>
  );
}

function QuestionPage({
  batch,
  question,
  answer,
  setAnswer,
  hidden,
}: {
  batch: QuestionBatch;
  question: Question;
  answer: Answer | undefined;
  setAnswer(value: Answer | undefined): void;
  hidden: boolean;
}) {
  const { text, selection, options, recommended } = question;
  const single = selection === 'single';
  const custom = answer?.custom;
  const customOpen = custom !== undefined;
  const input = useRef<HTMLInputElement>(null);
  return (
    <fieldset className="question-page ui-stack" hidden={hidden}>
      <legend>{text}</legend>
      <span className="ui-meta">
        {answer === null ? 'Skipped' : single ? 'Select one answer' : 'Select one or more'}
      </span>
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
                    setAnswer(
                      selected.length || customOpen
                        ? { options: selected, ...(text === undefined ? {} : { custom: text }) }
                        : undefined,
                    );
                  }}
                />
                <span className="ui-fill">
                  <span className="ui-row ui-wrap">
                    <span>{label}</span>
                    {recommended.includes(index) && <small className="ui-meta">Recommended</small>}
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
            Add a custom answer
          </Button>
          <label className="ui-field" hidden={!customOpen}>
            <span>Custom answer</span>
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
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const { questions, state } = batch;
  const { page, answers, open } = draft;
  const question = questions[page];
  if (!question) throw new Error('Invalid question page');
  const current = answers[page];
  const single = questions.length === 1;
  const queued = state === 'queued';
  const disabled = sending || blocked;
  const complete = answers.every(
    (value) => value === null || Boolean(value && (value.options.length || value.custom?.trim())),
  );
  const label = questions.length + (single ? ' question' : ' questions');
  const title = queued
    ? single
      ? 'Answer queued'
      : 'Answers queued'
    : label + (state === 'waiting' ? (single ? ' awaiting an answer' : ' awaiting answers') : ' to answer');
  function setAnswer(value: Answer | undefined) {
    const next = [...answers];
    next[page] = value;
    update({ answers: next });
  }
  async function answer(values: Answer[]) {
    if (signal.aborted || disabled) return;
    setSending(true);
    setError('');
    try {
      await submit(values);
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (!signal.aborted) setSending(false);
    }
  }
  return (
    <details
      id={id}
      className="ui-card ui-disclosure ui-pane"
      open={open}
      onToggle={({ currentTarget }) => {
        if (!signal.aborted && currentTarget.open !== open) update({ open: currentTarget.open });
      }}
    >
      <summary>
        <Icon name="chevron" />
        <span className="ui-row ui-fill">
          <strong className="ui-fill">{title}</strong>
          <Deadline deadline={state === 'waiting' ? batch.deadline : 0} time={time} received={received} />
        </span>
      </summary>
      <div className="ui-stack">
        <span className="ui-meta" role="status" hidden={queued || !blocked}>
          Finish the approval or stop the response to submit an answer.
        </span>
        <QuestionPage
          key={page + ':' + (current === null)}
          batch={batch}
          question={question}
          answer={current}
          setAnswer={setAnswer}
          hidden={queued}
        />
        <p className="hint" role="alert">
          {error}
        </p>
        <footer className="question-footer ui-row ui-wrap" hidden={queued}>
          <div className="ui-row ui-wrap">
            <div className="question-navigation ui-row" hidden={single}>
              <IconButton
                name={{ path: 'm15 5-7 7 7 7' }}
                label="Previous question"
                data-size="compact"
                disabled={page === 0}
                onClick={() => update({ page: page - 1 })}
              />
              <span className="ui-meta">
                {page + 1} of {questions.length}
              </span>
              <IconButton
                name="chevron"
                label="Next question"
                data-size="compact"
                disabled={page === questions.length - 1}
                onClick={() => update({ page: page + 1 })}
              />
            </div>
            <Button variant="quiet" onClick={() => setAnswer(current === null ? undefined : null)}>
              {current === null ? 'Undo skip' : 'Skip question'}
            </Button>
          </div>
          <div className="ui-actions">
            <Button
              variant="quiet"
              disabled={disabled}
              onClick={() => void answer(questions.map(() => null))}
            >
              Skip all
            </Button>
            <Button
              disabled={disabled}
              onClick={() => void answer(questions.map(({ recommended }) => ({ options: recommended })))}
            >
              Use recommended
            </Button>
            <Button
              variant="primary"
              disabled={disabled || !complete}
              onClick={() => {
                if (answers.every((value) => value !== undefined)) void answer(answers);
              }}
            >
              Submit
            </Button>
          </div>
        </footer>
      </div>
    </details>
  );
}
