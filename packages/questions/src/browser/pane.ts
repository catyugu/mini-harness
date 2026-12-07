import type { Context } from 'mini-harness/cordis';
import { fromMarkup, required } from '@mini-harness/ui-primitives/primitives';
import { type QuestionBatch, callKey, maxCustomLength } from '../shared/questions.ts';
import type { Answer } from '../shared/schema.ts';
export const questionStatus: Record<QuestionBatch['state'], string> = {
  waiting: 'Waiting for answer',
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

export function createPane(
  ctx: Context,
  batch: QuestionBatch,
  draft: Draft,
  submit: (answers: Answer[]) => Promise<void>,
) {
  const { miniPrimitives: ui } = ctx;
  const { questions } = batch;
  const title = document.createElement('strong');
  const body = fromMarkup(`<div class="ui-stack">
    <span class="ui-meta" role="timer" hidden></span>
    <span class="ui-meta" role="status" hidden></span>
    <fieldset class="question-page ui-stack"></fieldset>
    <div class="ui-row"><span class="ui-fill ui-meta"></span></div>
    <div class="ui-row ui-wrap"></div>
  </div>`);
  const countdown = required(body.querySelector<HTMLElement>('[role=timer]'));
  const status = required(body.querySelector<HTMLElement>('[role=status]'));
  const page = required(body.querySelector('fieldset'));
  const nav = required(body.querySelector<HTMLElement>('.ui-row'));
  const position = required(nav.firstElementChild);
  const actions = required(body.querySelector<HTMLElement>('.ui-wrap'));
  const pane = ui.disclosurePane(title, body);
  pane.open = draft.open;
  pane.ontoggle = () => (draft.open = pane.open);

  const previous = ui.iconButton('Previous question', { path: 'm15 5-7 7 7 7' });
  const next = ui.iconButton('Next question', 'chevron');
  nav.prepend(previous);
  nav.append(next);
  previous.onclick = () => showPage(draft.page - 1);
  next.onclick = () => showPage(draft.page + 1);

  const recommended = ui.button('Use recommended');
  const skipAll = ui.button('Skip all', 'quiet');
  const send = ui.button('Submit', 'primary');
  actions.append(recommended, skipAll, send);
  const error = ui.status('', 'alert');
  body.append(error);

  let deadline = 0;
  let blocked = false;
  let sending = false;
  function renderActions() {
    recommended.disabled = skipAll.disabled = send.disabled = sending || blocked;
    send.disabled ||= draft.answers.includes(undefined);
  }

  async function answer(answers: Answer[]) {
    sending = true;
    error.textContent = '';
    renderActions();
    try {
      await submit(answers);
    } catch (failure) {
      error.textContent = failure instanceof Error ? failure.message : String(failure);
    } finally {
      sending = false;
      renderActions();
    }
  }

  recommended.onclick = () => void answer(questions.map(({ recommended }) => ({ options: recommended })));
  skipAll.onclick = () => void answer(questions.map(() => null));
  send.onclick = () => {
    if (draft.answers.every((value) => value !== undefined)) void answer(draft.answers);
  };

  function showPage(index: number) {
    draft.page = index;
    previous.disabled = index === 0;
    next.disabled = index === questions.length - 1;
    position.textContent = index + 1 + ' / ' + questions.length;

    const { text, selection, options, recommended } = questions[index];
    const single = selection === 'single';
    const value = draft.answers[index];
    const legend = fromMarkup('<legend><strong></strong></legend>');
    required(legend.firstElementChild).textContent = text;
    const hint = ui.status(
      value === null ? 'Skipped' : single ? 'Choose one answer' : 'Choose one or more answers',
    );
    const skip = ui.button(value === null ? 'Undo skip' : 'Skip this question', 'quiet');
    skip.onclick = () => {
      draft.answers[index] = value === null ? undefined : null;
      showPage(index);
    };
    page.replaceChildren(legend, hint);
    page.oninput = null;
    if (value !== null) {
      const custom = fromMarkup<HTMLInputElement>('<input type="text">');
      custom.maxLength = maxCustomLength;
      custom.value = value?.custom ?? '';
      // Stable sorting preserves the model's option order within each group.
      const order = options
        .map((_, index) => index)
        .sort((a, b) => Number(recommended.includes(b)) - Number(recommended.includes(a)));
      const inputs = order.map((index) => {
        const { label, description } = options[index];
        const row = fromMarkup<HTMLLabelElement>(
          '<label class="ui-row"><input class="ui-fixed"><span></span></label>',
        );
        const control = required(row.querySelector('input'));
        control.type = single ? 'radio' : 'checkbox';
        control.name = callKey(batch);
        control.value = String(index);
        control.checked = value?.options.includes(index) ?? false;
        const caption = required(row.querySelector('span'));
        caption.textContent = label + (recommended.includes(index) ? ' · Recommended' : '');
        if (description) {
          const detail = fromMarkup('<small class="ui-meta"></small>');
          detail.textContent = description;
          caption.append(detail);
        }
        page.append(row);
        return control;
      });
      page.append(ui.field('Custom answer', custom));
      page.oninput = ({ target }) => {
        if (target !== custom && single) custom.value = '';
        const text = custom.value.trim();
        if (single && text) for (const input of inputs) input.checked = false;
        const options = inputs.filter((input) => input.checked).map((input) => Number(input.value));
        draft.answers[index] = options.length || text ? { options, custom: text || undefined } : undefined;
        renderActions();
      };
    }
    page.append(skip);
    renderActions();
  }

  showPage(draft.page);
  return {
    pane,
    tick(now: number) {
      const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
      const text = remaining ? questionStatus.waiting + ' · ' + remaining + ' s' : '';
      if (countdown.textContent !== text) countdown.textContent = text;
      countdown.hidden = !remaining;
    },
    update(next: QuestionBatch, restricted: boolean) {
      deadline = next.state === 'waiting' ? next.deadline : 0;
      blocked = restricted;
      title.textContent = 'Questions · ' + questions.length + ' · ' + questionStatus[next.state];
      const queued = next.state === 'queued';
      status.textContent = queued
        ? questionStatus.queued
        : blocked
          ? 'Finish the approval or stop the response to submit an answer.'
          : '';
      status.hidden = !status.textContent;
      page.hidden = actions.hidden = queued;
      nav.hidden = queued || questions.length === 1;
      renderActions();
    },
  };
}
